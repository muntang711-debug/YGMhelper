import {authHandler, memberSession, sessionCsrfValid, memberRatingKey, isVerifiedStudent} from "./auth.js";
import {adminHandler} from "./admin.js";
import {readTeacherNames, teacherDisplayName} from "./teacher-names.js";
import { validDate, dateParam, kstToday, baseMonday } from "../public/js/common.js";
import { HttpError, readBounded, SECURITY_HEADERS } from "./http.js";
import { decodeComciganPage, comciganTransport, comciganFieldKeys, decodeComciganPayload, decodeComciganText } from "./comcigan.js";

const SCHOOL = {
  officeCode: "B10",
  schoolCode: "7134139",
  name: "용곡중학교",
  region: "서울",
  // Fixed school name encoded as EUC-KR (not UTF-8 URL encoding).
  encodedName: "%BF%EB%B0%EE%C1%DF%C7%D0%B1%B3"
};

const NEIS_BASE = "https://open.neis.go.kr/hub";

class NeisError extends Error {
  constructor(message, code = "UPSTREAM_ERROR", status = 502) {
    super(message);
    this.name = "NeisError";
    this.code = code;
    this.status = status;
  }
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...SECURITY_HEADERS,
      ...headers
    }
  });
}

function cleanMealItem(value) {
  return value
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/&amp;/g, "&")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/<[^>]*>/g, "")
    .split("\n")
    .map((item) => item.trim())
    .filter(Boolean);
}

function readNeisResult(payload, serviceKey) {
  if (payload?.RESULT?.CODE) {
    return payload.RESULT;
  }

  const service = payload?.[serviceKey];

  if (!Array.isArray(service)) {
    const keys = payload && typeof payload === "object" ? Object.keys(payload) : [];
    throw new NeisError(
      keys.length
        ? `NEIS 응답 형식을 확인할 수 없어요. (${keys.join(", ")})`
        : "NEIS에서 예상하지 못한 응답을 반환했어요.",
      "INVALID_RESPONSE",
      502
    );
  }

  for (const part of service) {
    const head = part?.head;
    if (!Array.isArray(head)) continue;

    const resultPart = head.find((item) => item?.RESULT);
    const result = resultPart?.RESULT;

    if (result?.CODE) {
      return result;
    }
  }

  return null;
}

async function neisRequest(path, params, apiKey) {
  if (!apiKey) {
    throw new NeisError("NEIS 인증키가 설정되지 않았어요.", "INVALID_KEY", 500);
  }

  const url = new URL(NEIS_BASE + "/" + path);
  url.searchParams.set("KEY", apiKey);
  url.searchParams.set("Type", "json");
  url.searchParams.set("pIndex", "1");
  url.searchParams.set("pSize", "100");

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, String(value));
    }
  }

  // NEIS occasionally stops answering for a while. Retry transient failures once, then fall back to
  // the last successful answer for the same query so one slow upstream does not blank the page.
  const fallbackKey = neisFallbackKey(path, url);
  let lastError;
  for (let attempt = 0; attempt < NEIS_ATTEMPTS; attempt++) {
    try {
      const payload = await neisFetchOnce(url, path);
      await storeNeisFallback(fallbackKey, payload);
      return payload;
    } catch (error) {
      if (!(error instanceof NeisError) || !NEIS_TRANSIENT_CODES.has(error.code)) throw error;
      lastError = error;
    }
  }
  const cached = await readNeisFallback(fallbackKey);
  if (cached) {
    console.warn(JSON.stringify({event: "neis_fallback", path, code: lastError.code}));
    return cached;
  }
  throw lastError;
}

const NEIS_ATTEMPTS = 2;
const NEIS_ATTEMPT_TIMEOUT_MS = 5000;
const NEIS_FALLBACK_TTL = 86400;
const NEIS_TRANSIENT_CODES = new Set(["UPSTREAM_TIMEOUT", "NETWORK_ERROR", "HTTP_ERROR", "INVALID_RESPONSE"]);

function neisFallbackKey(path, url) {
  const query = new URLSearchParams(url.searchParams);
  query.delete("KEY");
  query.sort();
  return `https://neis-fallback.ygmhelper.internal/${path}?${query}`;
}

function edgeCache() {
  return typeof caches !== "undefined" && caches.default ? caches.default : null;
}

async function storeNeisFallback(key, payload) {
  const cache = edgeCache();
  if (!cache) return;
  try {
    await cache.put(key, new Response(JSON.stringify(payload), {headers: {"Content-Type": "application/json", "Cache-Control": `max-age=${NEIS_FALLBACK_TTL}`}}));
  } catch {}
}

async function readNeisFallback(key) {
  const cache = edgeCache();
  if (!cache) return null;
  try {
    const response = await cache.match(key);
    return response ? await response.json() : null;
  } catch {
    return null;
  }
}

async function neisFetchOnce(url, path) {
  let response;
  try {
    response = await fetch(url.toString(), {
      signal: AbortSignal.timeout(NEIS_ATTEMPT_TIMEOUT_MS),
      cf: {
        cacheTtl: 300,
        cacheEverything: true
      }
    });
  } catch (error) {
    if (["TimeoutError", "AbortError"].includes(error?.name)) throw new NeisError("NEIS 응답 대기 시간이 초과됐어요.", "UPSTREAM_TIMEOUT", 504);
    throw new NeisError("NEIS 서버에 연결하지 못했어요.", "NETWORK_ERROR", 502);
  }

  // The fetch signal also aborts a body that arrives too slowly, so map read failures the same way.
  let payload, bytes;
  try {
    bytes = await readBounded(response, 1024 * 1024, {timeoutMs: NEIS_ATTEMPT_TIMEOUT_MS});
  } catch (error) {
    if (["TimeoutError", "AbortError"].includes(error?.name) || error?.code === "READ_TIMEOUT") throw new NeisError("NEIS 응답 대기 시간이 초과됐어요.", "UPSTREAM_TIMEOUT", 504);
    if (error?.code === "BODY_TOO_LARGE") throw new NeisError("NEIS 응답이 허용 크기를 초과했어요.", "INVALID_RESPONSE", 502);
    throw new NeisError("NEIS 응답을 끝까지 받지 못했어요.", "NETWORK_ERROR", 502);
  }
  try { payload = JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw new NeisError("NEIS 응답 형식을 확인하지 못했어요.", "INVALID_RESPONSE", 502); }

  if (!response.ok) {
    throw new NeisError(
      `NEIS 서버 응답 오류 (${response.status})`,
      "HTTP_ERROR",
      502
    );
  }

  const result = readNeisResult(payload, path);

  if (result?.CODE === "ERROR-290") {
    throw new NeisError("NEIS 인증키가 유효하지 않아요.", "INVALID_KEY", 502);
  }

  if (result?.CODE === "ERROR-300") {
    throw new NeisError("NEIS 요청값이 누락됐어요.", "BAD_REQUEST", 400);
  }

  if (result?.CODE === "ERROR-337") {
    throw new NeisError("NEIS 일일 호출 한도를 초과했어요.", "RATE_LIMIT", 429);
  }

  if (result?.CODE && result.CODE.startsWith("ERROR-")) {
    throw new NeisError(
      "NEIS에서 요청을 처리하지 못했어요.",
      result.CODE,
      502
    );
  }

  return payload;
}

function extractRows(payload, serviceKey) {
  const service = payload?.[serviceKey];
  if (!Array.isArray(service)) return [];

  for (const part of service) {
    if (Array.isArray(part?.row)) return part.row;
  }

  return [];
}

const COMCIGAN_URL = "http://comci.net:4082";
const COMCIGAN_CACHE_TTL = 30;
const COMCIGAN_CURRENT_WEEK_TTL = 15;

let comciganCodeCache = null;
let comciganCodeCacheExpiresAt = 0;
let comciganSchoolCache = null;
let comciganSchoolCacheExpiresAt = 0;
const comciganWeekCache = new Map();

async function fetchComciganText(url, { eucKr = false, cacheTtl = COMCIGAN_CACHE_TTL, requestToken = null, body = null } = {}) {
  let response;

  const fetchOptions = {
    method: body === null ? "GET" : "POST",
    ...(body === null ? {} : { body }),
    headers: {
      ...(body === null ? {} : { "Content-Type": "text/plain;charset=UTF-8" }),
      "Accept": "*/*",
      "Accept-Language": "ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7",
      "Cache-Control": "no-cache",
      "Pragma": "no-cache",
      "Referer": `${COMCIGAN_URL}/st`,
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/154.0.0.0 Safari/537.36",
      "X-Requested-With": "XMLHttpRequest",
      ...(requestToken ? { "X-Hour-Token": requestToken } : {})
    },
    signal: AbortSignal.timeout(10000)
  };

  if (cacheTtl > 0) {
    fetchOptions.cf = {
      cacheTtl,
      cacheEverything: true
    };
  } else {
    fetchOptions.cf = {
      cacheTtl: 0,
      cacheEverything: false
    };
  }

  try {
    response = await fetch(url, fetchOptions);
  } catch (error) {
    if (["TimeoutError", "AbortError"].includes(error?.name)) throw new HttpError("COMCIGAN_TIMEOUT", "컴시간 응답 대기 시간이 초과됐어요.", 504);
    throw new HttpError("COMCIGAN_ERROR", "컴시간 서버에 연결하지 못했어요.");
  }

  if (!response.ok) {
    throw new HttpError("COMCIGAN_HTTP_ERROR", "컴시간 서버 응답을 확인하지 못했어요.");
  }

  const bytes = await readBounded(response, 4 * 1024 * 1024);
  return new TextDecoder(eucKr ? "euc-kr" : "utf-8").decode(bytes);
}

async function getComciganCodes(refresh = false) {
  if (!refresh && comciganCodeCache && comciganCodeCacheExpiresAt > Date.now()) {
    return comciganCodeCache;
  }

  const html = decodeComciganPage(await fetchComciganText(`${COMCIGAN_URL}/st${refresh ? '?refresh=' + Date.now() : ''}`, {
    eucKr: true,
    cacheTtl: refresh ? 0 : 300
  }));

  const transport = comciganTransport(html);
  const routeMatch = html.match(/\.\/(\d+)\?(\d+)l/) || (transport.endpoint ? [null,transport.endpoint,transport.searchPrefix] : null);
  const fields = comciganFieldKeys(html);

  if (!routeMatch || !fields.code0 || !fields.teacherKey || !fields.subjectKey || !fields.updateKey || !fields.changedKey || !fields.originalKey) {
    throw new HttpError("COMCIGAN_ERROR", "컴시간 데이터 형식을 확인하지 못했어요.");
  }

  if (refresh) comciganSchoolCache = null;
  comciganCodeCache = {
    ...transport,
    ...fields,
    locationKey: fields.locationKey || '자료245',
    endpoint: routeMatch[1],
    searchPrefix: routeMatch[2]
  };
  comciganCodeCacheExpiresAt = Date.now() + 5 * 60 * 1000;

  return comciganCodeCache;
}

async function resolveComciganSchool(codes) {
  if (comciganSchoolCache && comciganSchoolCacheExpiresAt > Date.now()) {
    return comciganSchoolCache;
  }

  const encodedName = SCHOOL.encodedName;
  const search = codes.packedSchoolSearch ? encodeURIComponent(btoa(`${codes.searchPrefix}l${encodeURIComponent(SCHOOL.name)}${codes.schoolSearchSuffix}`)) : `${codes.searchPrefix}l${encodedName}${codes.schoolSearchSuffix}`;
  const post = codes.requestMethod === "POST";
  const responseText = await fetchComciganText(
    `${COMCIGAN_URL}/${codes.endpoint}${post ? "" : "?" + search}`,
    { cacheTtl: post || codes.requestToken ? 0 : 3600, requestToken: codes.requestToken, body: post ? search : null }
  );

  const cleaned = (await decodeComciganPayload(responseText, codes.encryptionKey)).replace(/\0/g, "").trim();

  let payload;
  try {
    payload = JSON.parse(cleaned);
  } catch (error) {
    throw new HttpError("COMCIGAN_ERROR", "컴시간 학교 검색 응답을 해석하지 못했어요.");
  }

  const schools = Array.isArray(payload?.학교검색) ? payload.학교검색.map(row=>Array.isArray(row)?row.map((value,i)=>i?decodeComciganText(value,codes.textKey):value):row) : [];
  const exactMatches = schools.filter(
    (school) => school?.[1] === SCHOOL.region && school?.[2] === SCHOOL.name
  );

  const match = exactMatches[0];
  const codeIndex = codes.schoolDivisor ? Math.floor(Number(match?.[0]) / codes.schoolDivisor) + codes.schoolOffset : 3;
  const resolvedCode = match?.[codeIndex];

  if (!match || !Number.isInteger(Number(resolvedCode)) || Number(resolvedCode) <= 0) {
    throw new HttpError("COMCIGAN_ERROR", "컴시간에 용곡중학교 시간표가 등록되어 있지 않거나 학교를 찾지 못했어요.");
  }

  comciganSchoolCache = {
    localCode: Number(match[0]) || 0,
    region: String(match[1] || ""),
    name: String(match[2] || SCHOOL.name),
    code: Number(resolvedCode)
  };
  comciganSchoolCacheExpiresAt = Date.now() + 24 * 60 * 60 * 1000;

  return comciganSchoolCache;
}

function dateParts(date) {
  const value = String(date);
  return {
    year: Number(value.slice(0, 4)),
    month: Number(value.slice(4, 6)),
    day: Number(value.slice(6, 8))
  };
}

function utcDayValue(parts) {
  return Date.UTC(parts.year, parts.month - 1, parts.day);
}

function weekdayOf(parts) {
  return new Date(utcDayValue(parts)).getUTCDay();
}

function comciganWeekForDate(date) {
  // Week 0 is the week Comcigan calls current: from Saturday that is already the coming week.
  const target = dateParts(date);
  const mondayValue = baseMonday(kstToday()).getTime();
  const diffDays = Math.round((utcDayValue(target) - mondayValue) / 86400000);

  if (diffDays < 0 || diffDays > 13) return null;
  return diffDays >= 7 ? 1 : 0;
}

function getComciganDayIndex(date) {
  const weekday = weekdayOf(dateParts(date));
  return weekday >= 1 && weekday <= 5 ? weekday : null;
}

function cleanComciganJson(rawText) {
  const line = rawText
    .replace(/\0/g, "")
    .split("\\n")[0]
    .trim();

  const end = line.lastIndexOf("}");
  return end >= 0 ? line.slice(0, end + 1) : line;
}

function asPositiveNumber(value) {
  const numeric = Number(value);
  return Number.isInteger(numeric) && numeric > 0 ? numeric : 0;
}

function decodeComciganLesson(value, subjects, teachers) {
  const raw = String(value ?? "0");
  const changed = raw.startsWith(">");
  const numeric = Number(changed ? raw.slice(1) : raw);

  if (!Number.isFinite(numeric) || numeric <= 0) {
    return {
      subject: "",
      teacher: "",
      changed,
      raw: value
    };
  }

  const subjectIndex = Math.floor(numeric / 1000);
  const teacherIndex = numeric % 1000;

  return {
    subject: subjects[subjectIndex] || "",
    teacher: teachers[teacherIndex] || "",
    teacherId: teacherIndex,
    changed,
    raw: value
  };
}

function decodeComciganLocation(value) {
  const raw = String(value ?? "").trim();
  if (!raw || raw === "0") return "";

  const separator = raw.indexOf("_");
  const location = separator >= 0 ? raw.slice(separator + 1).trim() : raw;

  return location.replace(/^\d+$/, "").trim();
}

// Timetable sources are read from storage on the request path. A cron job refreshes them every
// minute, so a visitor waits for a storage read, not for Comcigan or NEIS.
// Everything lives in one KV key to keep reads and writes low (KV free plan: 100,000 reads and
// 1,000 writes a day). In front of KV sit isolate memory (30 s) and the colo cache (60 s), and the
// cron writes only when something changed, or hourly so readers can tell the copy is still checked.
const STORE_KEY = "timetable:v1";
const STORE_EDGE_URL = "https://timetable-store.ygmhelper.internal/v1";
const STORED_TRUST_MS = 75 * 60 * 1000;
const STORED_HEARTBEAT_MS = 60 * 60 * 1000;
const STORED_MEMORY_MS = 30 * 1000;
const storeMemory = new WeakMap();
const storeWrites = new WeakMap();

function configuredSchoolCode(env) {
  const code = Number(env.COMCIGAN_SCHOOL_CODE);
  return Number.isSafeInteger(code) && code > 0 ? code : null;
}

function weekMonday(weekNum) {
  return dateParam(new Date(baseMonday(kstToday()).getTime() + weekNum * 7 * 86400000));
}

// {value: {[section]: {[monday]: {at, data}}}, writtenAt}
async function readStore(store) {
  const memory = storeMemory.get(store);
  if (memory?.expiresAt > Date.now()) return memory.stored;
  const cache = edgeCache();
  let stored = null;
  try {
    const hit = await cache?.match(STORE_EDGE_URL);
    if (hit) stored = await hit.json();
    else {
      const {value, metadata} = await store.getWithMetadata(STORE_KEY, {type: "json", cacheTtl: 60});
      stored = {value: value || {}, writtenAt: metadata?.writtenAt || 0};
      await cache?.put(STORE_EDGE_URL, new Response(JSON.stringify(stored), {headers: {"Cache-Control": "max-age=60"}}));
    }
  } catch {
    stored = null;
  }
  if (stored) storeMemory.set(store, {stored, expiresAt: Date.now() + STORED_MEMORY_MS});
  return stored;
}

const withoutTimes = value => JSON.stringify(value, (key, item) => key === "at" ? undefined : item);

// Puts fresh pieces into the stored copy, dropping weeks that already ended.
async function writeStore(store, pieces) {
  const now = Date.now(), oldest = weekMonday(0);
  // What this isolate last wrote saves the cron a KV read every minute.
  const previous = storeWrites.get(store) || await (async () => {
    const {value, metadata} = await store.getWithMetadata(STORE_KEY, {type: "json"});
    return {value: value || {}, writtenAt: metadata?.writtenAt || 0};
  })();
  const value = {};
  for (const [section, weeks] of Object.entries(previous.value)) {
    for (const [monday, piece] of Object.entries(weeks)) if (monday >= oldest) (value[section] ||= {})[monday] = piece;
  }
  for (const {section, monday, data} of pieces) (value[section] ||= {})[monday] = {at: now, data};
  if (withoutTimes(value) === withoutTimes(previous.value) && now - previous.writtenAt < STORED_HEARTBEAT_MS) return;
  await store.put(STORE_KEY, JSON.stringify(value), {metadata: {writtenAt: now}});
  storeWrites.set(store, {value, writtenAt: now});
  storeMemory.set(store, {stored: {value, writtenAt: now}, expiresAt: now + STORED_MEMORY_MS});
}

// Stored copy if it is recent, otherwise the live source; an old copy still beats an error.
// When each answer was last checked against its source, so the page can ask for a live check.
const checkedAt = new WeakMap();

// A live check ("check") goes to the source at most once per LIVE_WINDOW_MS per isolate and per
// Cloudflare location, however many visitors ask; everyone in the window shares its result.
const LIVE_WINDOW_MS = 15 * 1000;
const liveMemory = new Map();

async function liveOnce(ctx, section, monday, live) {
  const id = `${section}/${monday}`, url = `https://timetable-live.ygmhelper.internal/${id}`, cache = edgeCache();
  const memory = liveMemory.get(id);
  if (memory && (memory.pending || memory.expiresAt > Date.now())) return memory.result;
  const result = (async () => {
    const hit = await cache?.match(url).catch(() => null);
    if (hit) return hit.json();
    const fetched = {at: Date.now(), data: await live()};
    const put = cache?.put(url, new Response(JSON.stringify(fetched), {headers: {"Cache-Control": `max-age=${LIVE_WINDOW_MS / 1000}`}})).catch(() => {});
    if (put) ctx?.waitUntil ? ctx.waitUntil(put) : await put;
    return fetched;
  })();
  liveMemory.set(id, {pending: true, result});
  try {
    const fetched = await result;
    liveMemory.set(id, {result, expiresAt: fetched.at + LIVE_WINDOW_MS});
    return fetched;
  } catch (error) {
    liveMemory.delete(id);
    throw error;
  }
}

async function storedOrLive(env, ctx, section, monday, live, {fresh = false, check = false, accept = () => true} = {}) {
  const store = env.TIMETABLE_CACHE;
  if (!store) return live();
  const piece = (await readStore(store))?.value[section]?.[monday];
  if (!fresh && !check && piece && Date.now() - piece.at < STORED_TRUST_MS) {
    checkedAt.set(piece.data, piece.at);
    return piece.data;
  }
  let fetched;
  try {
    fetched = fresh ? {at: Date.now(), data: await live()} : await liveOnce(ctx, section, monday, live);
  } catch (error) {
    if (piece) return piece.data;
    throw error;
  }
  if (accept(fetched.data)) {
    const write = writeStore(store, [{section, monday, data: fetched.data}]).catch(() => {});
    if (ctx?.waitUntil) ctx.waitUntil(write); else await write;
  }
  checkedAt.set(fetched.data, fetched.at);
  return fetched.data;
}

// ?fresh=1 is the refresh button (always the source); ?check=1 is the page's own follow-up live check.
function sourceMode(url) {
  return {fresh: url.searchParams.get("fresh") === "1", check: url.searchParams.get("check") === "1"};
}

// How long ago the answer was checked against Comcigan, when known.
function checkedAgo(data) {
  const at = data && checkedAt.get(data);
  return at ? {checkedAgo: Math.max(0, Date.now() - at)} : {};
}

async function fetchComciganWeek(weekNum, env, {fresh = false, check = false} = {}, ctx = null) {
  const schoolCode = configuredSchoolCode(env);
  const live = () => fetchComciganWeekLive(weekNum, schoolCode);
  // With storage, its own memory layer replaces the per-isolate snapshot below.
  if (schoolCode && env.TIMETABLE_CACHE) return storedOrLive(env, ctx, `comcigan-${schoolCode}`, weekMonday(weekNum), live, {fresh, check, accept: value => value.school.code === schoolCode});
  const weekKey = `${schoolCode || 'discovery'}-${weekMonday(weekNum)}`;
  const ttl = weekNum === 0 ? (schoolCode ? COMCIGAN_CURRENT_WEEK_TTL : 0) : COMCIGAN_CACHE_TTL;
  const cached = comciganWeekCache.get(weekKey);
  if (!fresh && cached?.expiresAt > Date.now()) return cached.value;

  // An earlier request completing after a refresh must not replace its snapshot.
  const entry = {expiresAt: 0};
  for (const [key, candidate] of comciganWeekCache) {
    if (candidate.expiresAt && candidate.expiresAt <= Date.now()) comciganWeekCache.delete(key);
  }
  if (ttl) comciganWeekCache.set(weekKey, entry);
  try {
    const value = await live();
    if (ttl && (!schoolCode || value.school.code === schoolCode) && comciganWeekCache.get(weekKey) === entry) {
      entry.value = value;
      entry.expiresAt = Date.now() + ttl * 1000;
    }
    return value;
  } finally {
    if (!entry.expiresAt && comciganWeekCache.get(weekKey) === entry) comciganWeekCache.delete(weekKey);
  }
}

async function fetchComciganWeekLive(weekNum, schoolCode) {
  try {
    return await fetchComciganWeekOnce(weekNum, {schoolCode});
  } catch (error) {
    if (!(error instanceof HttpError) || !["COMCIGAN_ERROR", "COMCIGAN_HTTP_ERROR"].includes(error.code)) throw error;
    // Rediscover the endpoint and check the school by name if the fast path fails.
    return fetchComciganWeekOnce(weekNum, {refresh: true});
  }
}

// Only what the timetable answers read is kept, so the stored copy stays small.
async function fetchComciganWeekOnce(weekNum, {refresh = false, schoolCode} = {}) {
  const codes = await getComciganCodes(refresh);
  const school = schoolCode ? {code: schoolCode, name: SCHOOL.name} : await resolveComciganSchool(codes);

  const payload = `${codes.code0}_${school.code}_0_${weekNum + 1}${codes.payloadSuffix}`;
  const encoded = btoa(payload);
  const post = codes.requestMethod === "POST";
  const upstream = await fetchComciganText(
    `${COMCIGAN_URL}/${codes.endpoint}${post ? "" : "?" + encoded}`,
    { cacheTtl: 0, requestToken: codes.requestToken, body: post ? encoded : null }
  );

  let response;
  try {
    response = JSON.parse(cleanComciganJson(await decodeComciganPayload(upstream, codes.encryptionKey)));
  } catch (error) {
    throw new HttpError("COMCIGAN_ERROR", "컴시간 시간표 응답을 해석하지 못했어요.");
  }

  const decodeNames=value=>Array.isArray(value)?value.map(text=>decodeComciganText(text,codes.textKey)):value;
  const teachers = decodeNames(response[codes.teacherKey]);
  const subjects = decodeNames(response[codes.subjectKey]);
  const dailyTimetable = response[codes.changedKey];
  const originalTimetable = response[codes.originalKey];

  if (!Array.isArray(teachers) || !teachers.length || teachers.length > 1000 ||
      !Array.isArray(subjects) || !subjects.length || subjects.length > 1000 ||
      !Array.isArray(dailyTimetable) || !Array.isArray(originalTimetable) ||
      dailyTimetable.length > 4 || originalTimetable.length > 4) {
    throw new HttpError("COMCIGAN_ERROR", "컴시간 시간표 데이터가 예상한 형식이 아니에요.");
  }

  return {
    school,
    updatedAt: decodeComciganText(response[codes.updateKey], codes.textKey) || "",
    classes: [null, 1, 2, 3].map(grade => grade && classNumbersFromComcigan(response, dailyTimetable, originalTimetable, grade)),
    teachers,
    subjects,
    dailyTimetable,
    originalTimetable,
    locationMatrix: response[codes.locationKey]
  };
}

function classNumbersFromComcigan(response, dailyTimetable, originalTimetable, grade) {
  let count = asPositiveNumber(response?.학급수?.[grade]);
  const virtualCount = asPositiveNumber(response?.가상학급수?.[grade]);

  if (count > 99 || virtualCount > 99) throw new HttpError("COMCIGAN_INVALID_RESPONSE", "컴시간 학급 정보를 확인하지 못했어요.");

  if (count > 0) {
    count = Math.max(0, count - virtualCount);
    return Array.from({ length: count }, (_, index) => index + 1);
  }

  const gradeData = dailyTimetable?.[grade] || originalTimetable?.[grade];
  if (!Array.isArray(gradeData)) return [];
  if (gradeData.length > 100) throw new HttpError("COMCIGAN_INVALID_RESPONSE", "컴시간 학급 정보를 확인하지 못했어요.");

  return Array.from({ length: Math.max(0, gradeData.length - 1) }, (_, index) => index + 1);
}

// Signed-out visitors get a teaser: grade 1 class 1 only, whatever they ask for.
async function publicTimetable(url, env) {
  const date=url.searchParams.get("date")||"", grade="1", className="1";
  if(!validDate(date))return json({ok:false,error:"날짜를 확인해 주세요."},400);
  if(comciganWeekForDate(date)===null)return json({ok:true,date,grade,class:className,classes:[],items:[],available:false,preview:true,source:"neis"});
  const monday=new Date(utcDayValue(dateParts(date))),weekday=monday.getUTCDay();monday.setUTCDate(monday.getUTCDate()-(weekday===0?6:weekday-1));
  const friday=new Date(monday);friday.setUTCDate(friday.getUTCDate()+4);
  const rows=extractRows(await neisRequest("misTimetable",{ATPT_OFCDC_SC_CODE:SCHOOL.officeCode,SD_SCHUL_CODE:SCHOOL.schoolCode,GRADE:grade,TI_FROM_YMD:dateParam(monday),TI_TO_YMD:dateParam(friday),pSize:"1000"},env.NEIS_API_KEY),"misTimetable");
  const classes=[...new Set(rows.filter(r=>String(r.GRADE)===grade).map(r=>Number(r.CLASS_NM)).filter(n=>Number.isInteger(n)&&n>0&&n<=99))].sort((a,b)=>a-b);
  const days=Array.from({length:5},(_,i)=>{const day=new Date(monday);day.setUTCDate(day.getUTCDate()+i);const key=dateParam(day);return {ok:true,date:key,grade,class:className,classes,source:"neis",preview:true,items:rows.filter(r=>r.ALL_TI_YMD===key&&String(r.GRADE)===grade&&Number(r.CLASS_NM)===Number(className)&&Number(r.PERIO)>=1&&Number(r.PERIO)<=16).map(r=>({period:Number(r.PERIO),subject:String(r.ITRT_CNTNT||"").trim(),changed:false})),available:true};});
  const selected=days.find(d=>d.date===date)||{...days[0],date,items:[],available:false};
  return json({...selected,...url.pathname==="/api/timetable"&&url.searchParams.get("view")==="week"?{days,weekStart:dateParam(monday)}:{}});
}

// Exam days by grade for the week starting on monday: on those days NEIS replaces Comcigan.
function examDatesForWeek(monday, env, ctx, fresh = false) {
  return storedOrLive(env, ctx, "exams", monday, () => fetchExamDates(monday, env), {fresh});
}

async function fetchExamDates(monday, env) {
  const sunday = new Date(utcDayValue(dateParts(monday)) + 6 * 86400000);
  const schedule = extractRows(await neisRequest("SchoolSchedule", {ATPT_OFCDC_SC_CODE: SCHOOL.officeCode, SD_SCHUL_CODE: SCHOOL.schoolCode, AA_FROM_YMD: monday, AA_TO_YMD: dateParam(sunday), pSize: "1000"}, env.NEIS_API_KEY), "SchoolSchedule");
  const exams = schedule.filter(row => /(?:중간|기말)(?:시험|고사|평가)/.test(String(row.EVENT_NM || "").replace(/\s/g, "")) && validDate(row.AA_YMD));
  return Object.fromEntries(["ONE_GRADE_EVENT_YN", "TW_GRADE_EVENT_YN", "THREE_GRADE_EVENT_YN"].map((field, index) => [index + 1, exams.filter(row => row[field] !== "N").map(row => row.AA_YMD)]));
}

// A request owns one schedule scan, one optional NEIS timetable, and one lazy Comcigan snapshot.
async function handleTimetable(url, env, ctx) {
  const date = url.searchParams.get("date") || "";
  const grade = url.searchParams.get("grade") || "";
  const className = url.searchParams.get("class") || "";
  const weekly = url.searchParams.get("view") === "week";
  if (!validDate(date) || !/^[1-3]$/.test(grade) || !/^\d{1,2}$/.test(className) || Number(className) < 1 || Number(className) > 99 || comciganWeekForDate(date) === null || (!weekly && getComciganDayIndex(date) === null)) {
    return handleComciganTimetable(url, env);
  }
  const monday = new Date(utcDayValue(dateParts(date)));
  const weekday = monday.getUTCDay();
  monday.setUTCDate(monday.getUTCDate() - (weekday === 0 ? 6 : weekday - 1));
  const sunday = new Date(monday); sunday.setUTCDate(sunday.getUTCDate() + 6);
  const school = {ATPT_OFCDC_SC_CODE: SCHOOL.officeCode, SD_SCHUL_CODE: SCHOOL.schoolCode};
  const examDates = new Set((await examDatesForWeek(dateParam(monday), env, ctx, sourceMode(url).fresh))[grade]);
  const targetDates = weekly ? Array.from({length: 5}, (_, i) => {const d = new Date(monday); d.setUTCDate(d.getUTCDate() + i); return dateParam(d);}) : [date];
  const needsNeis = targetDates.some(value => examDates.has(value));
  const rows = needsNeis ? extractRows(await neisRequest("misTimetable", {...school, GRADE: grade, TI_FROM_YMD: dateParam(monday), TI_TO_YMD: dateParam(sunday), pSize: "1000"}, env.NEIS_API_KEY), "misTimetable") : [];
  let comcigan;
  const days = [];
  for (const target of targetDates) {
    if (examDates.has(target)) {
      const classes = [...new Set(rows.filter(r => String(r.GRADE) === grade).map(r => Number(r.CLASS_NM)).filter(n => Number.isInteger(n) && n > 0 && n <= 99))].sort((a,b) => a-b);
      const periods = new Map();
      for (const row of rows) {
        if (row.ALL_TI_YMD !== target || String(row.GRADE) !== grade || Number(row.CLASS_NM) !== Number(className)) continue;
        const period = Number(row.PERIO), subject = String(row.ITRT_CNTNT || "").trim();
        if (!Number.isInteger(period) || period < 1 || period > 16 || !subject) continue;
        if (!periods.has(period)) periods.set(period, new Set());
        periods.get(period).add(subject);
      }
      const items = [...periods].sort(([a],[b]) => a-b).map(([period, subjects]) => ({period, subject: [...subjects].join(" / "), changed: false}));
      days.push({ok: true, date: target, grade, class: className, school: SCHOOL.name, classes, items, source: "neis", available: items.length > 0});
    } else {
      comcigan ||= await fetchComciganWeek(comciganWeekForDate(date), env, sourceMode(url), ctx);
      days.push(comciganDay(target, grade, className, env, comcigan));
    }
  }
  if (!weekly) return json(days[0]);
  const selected = days.find(day => day.date === date) || {...days[0], items: [], available: false};
  return json({...selected, date, days, weekStart: dateParam(monday), ...checkedAgo(comcigan), ...env.TIMETABLE_KEEP ? {keep: true} : {}});
}

async function handleComciganTimetable(url, env) {
  const date = url.searchParams.get("date") || "";
  const grade = url.searchParams.get("grade") || "";
  const className = url.searchParams.get("class") || "";

  if (!validDate(date)) {
    return json({ ok: false, error: "날짜 형식이 올바르지 않아요." }, 400);
  }

  if (!/^[1-3]$/.test(grade)) {
    return json({ ok: false, error: "학년 값이 올바르지 않아요." }, 400);
  }

  if (!/^\d{1,2}$/.test(className) || Number(className) < 1 || Number(className) > 99) {
    return json({ ok: false, error: "반 값이 올바르지 않아요." }, 400);
  }

  const weekNum = comciganWeekForDate(date);
  if (weekNum === null) {
    return json({
      ok: true,
      date,
      grade,
      class: className,
      classes: [],
      items: [],
      source: "comcigan",
      available: false,
      message: "컴시간에서는 현재 주와 다음 주까지만 조회할 수 있어요."
    }, 200, {
      "Cache-Control": "no-store"
    });
  }

  if (getComciganDayIndex(date) === null) {
    return json({
      ok: true,
      date,
      grade,
      class: className,
      classes: [],
      items: [],
      source: "comcigan",
      available: false,
      message: "주말에는 시간표가 없어요."
    }, 200, {
      "Cache-Control": "no-store"
    });
  }

  return json(comciganDay(date, grade, className, env, await fetchComciganWeek(weekNum, env, sourceMode(url))));
}

// One weekday of one class from a Comcigan snapshot, as a plain answer object.
function comciganDay(date, grade, className, env, data) {
  const classes = data.classes[Number(grade)];
  const dayIndex = getComciganDayIndex(date);
  const gradeNumber = Number(grade);
  const classNumber = Number(className);

  if (!classes.includes(classNumber)) {
    return {
      ok: true,
      date,
      grade,
      class: className,
      school: data.school.name,
      classes,
      items: [],
      source: "comcigan",
      available: false,
      invalidClass: true,
      message: "선택한 반의 시간표가 없어요.",
      updatedAt: data.updatedAt
    };
  }

  const dayData = data.dailyTimetable?.[gradeNumber]?.[classNumber]?.[dayIndex];
  const originalDayData = data.originalTimetable?.[gradeNumber]?.[classNumber]?.[dayIndex];

  // Daily data is authoritative: an empty day must stay empty.
  const maxPeriod = asPositiveNumber(dayData?.[0]);

  for (const day of [originalDayData, dayData]) {
    if (day && (!Array.isArray(day) || !Number.isInteger(Number(day[0])) || Number(day[0]) < 0 || Number(day[0]) > 16 || day.length > 17)) {
      throw new HttpError("COMCIGAN_INVALID_RESPONSE", "컴시간 교시 정보를 확인하지 못했어요.");
    }
  }

  const names = env.TEACHER_NAMES_VERIFIED ? readTeacherNames(env.TEACHER_NAME_MAP, date, data.school.code) : null;
  const items = [];

  for (let period = 1; period <= maxPeriod; period += 1) {
    const originalValue = originalDayData?.[period] ?? 0;
    const dailyValue = dayData?.[period] ?? 0;
    const lesson = decodeComciganLesson(dailyValue, data.subjects, data.teachers);
    const originalLesson = decodeComciganLesson(originalValue, data.subjects, data.teachers);

    if (!lesson.subject) continue;

    const locationValue = data.locationMatrix?.[gradeNumber]?.[classNumber]?.[dayIndex]?.[period];
    const location = decodeComciganLocation(locationValue);

    items.push({
      period,
      subject: lesson.subject,
      teacher: env.TEACHER_NAMES_VERIFIED ? teacherDisplayName(lesson.teacher, lesson.teacherId, names) : lesson.teacher.replace(/[^*]$/, '*'),
      // Rooms say where students are during the day, so only verified students see them.
      location: env.TEACHER_NAMES_VERIFIED ? location : "",
      changed: Boolean(lesson.changed || dailyValue !== originalValue),
      originalSubject: originalLesson.subject || ""
    });
  }

  return {
    ok: true,
    date,
    grade,
    class: className,
    school: data.school.name,
    classes,
    items,
    source: "comcigan",
    available: items.length > 0,
    updatedAt: data.updatedAt
  };
}

async function handleTeacherTimetable(url, env, ctx) {
  const date=url.searchParams.get('date')||'',week=validDate(date)?comciganWeekForDate(date):null;
  const requested=url.searchParams.get('teacher')||'';
  if(week===null||!validDate(date)||!/^\d{0,3}$/.test(requested))return json({ok:false,error:'조회 날짜와 선생님을 확인해 주세요.'},400);
  const data=await fetchComciganWeek(week,env,sourceMode(url),ctx);
  if(data.school.code!==40807)throw new HttpError('COMCIGAN_ERROR','학교 코드를 확인하지 못했어요.');
  const names=readTeacherNames(env.TEACHER_NAME_MAP,date,40807);
  const teachers=data.teachers.flatMap((name,id)=>id&&name?[{id:String(id),name:teacherDisplayName(name,id,names)}]:[]);
  const selected=requested||teachers[0]?.id;
  if(!teachers.some(t=>t.id===selected))return json({ok:false,error:'선생님을 찾을 수 없어요.'},400);
  const monday=new Date(utcDayValue(dateParts(date))),weekday=monday.getUTCDay();monday.setUTCDate(monday.getUTCDate()-(weekday===0?6:weekday-1));
  const days=Array.from({length:5},(_,i)=>{const d=new Date(monday);d.setUTCDate(d.getUTCDate()+i);return {date:dateParam(d),items:[]};});
  for(let day=1;day<=5;day++){
    const periods=new Map();
    for(let grade=1;grade<=3;grade++)for(const classNumber of data.classes[grade]){
      const daily=data.dailyTimetable?.[grade]?.[classNumber]?.[day],original=data.originalTimetable?.[grade]?.[classNumber]?.[day];
      if(daily&&(!Array.isArray(daily)||!Number.isInteger(Number(daily[0]))||Number(daily[0])<0||Number(daily[0])>16||daily.length>17))throw new HttpError('COMCIGAN_INVALID_RESPONSE','교사 시간표 형식을 확인하지 못했어요.');
      for(let period=1;period<=Number(daily?.[0]||0);period++){
        const lesson=decodeComciganLesson(daily[period],data.subjects,data.teachers);if(String(lesson.teacherId)!==selected||!lesson.subject)continue;
        if(!periods.has(period))periods.set(period,{period,subjects:new Set(),classes:new Set(),locations:new Set(),changed:false});
        const item=periods.get(period);item.subjects.add(lesson.subject);item.classes.add(`${grade}-${classNumber}`);
        const location=decodeComciganLocation(data.locationMatrix?.[grade]?.[classNumber]?.[day]?.[period]);if(location)item.locations.add(location);
        item.changed ||= Boolean(lesson.changed||daily[period]!==original?.[period]);
      }
    }
    days[day-1].items=[...periods.values()].sort((a,b)=>a.period-b.period).map(item=>({period:item.period,subject:[...item.subjects].join(' / '),classLabel:[...item.classes].join(', '),location:[...item.locations].join(' / '),changed:item.changed}));
  }
  return json({ok:true,date,school:data.school.name,schoolCode:40807,mode:'teacher',teachers,teacherId:selected,teacherName:teachers.find(t=>t.id===selected).name,weekStart:days[0].date,days,source:'comcigan',...checkedAgo(data),...env.TIMETABLE_KEEP?{keep:true}:{}});
}

async function handleMeal(url, env) {
  const date = url.searchParams.get("date") || "";

  if (!validDate(date)) {
    return json({ ok: false, error: "날짜 형식이 올바르지 않아요." }, 400);
  }

  const payload = await neisRequest("mealServiceDietInfo", {
    ATPT_OFCDC_SC_CODE: SCHOOL.officeCode,
    SD_SCHUL_CODE: SCHOOL.schoolCode,
    MLSV_YMD: date,
    MMEAL_SC_CODE: "2"
  }, env.NEIS_API_KEY);

  const rows = extractRows(payload, "mealServiceDietInfo");
  const row = rows.find((item) => item.MMEAL_SC_CODE === "2") || rows[0];

  if (!row) {
    return json({
      ok: true,
      date,
      items: [],
      calories: "",
      available: false
    }, 200, {
      "Cache-Control": "public, max-age=300"
    });
  }

  return json({
    ok: true,
    date,
    items: cleanMealItem(row.DDISH_NM || ""),
    calories: row.CAL_INFO || "",
    available: true
  }, 200, {
    "Cache-Control": "public, max-age=300"
  });
}


function validMealRatingDate(value) {
  return validDate(value);
}

async function readMealRatingSummary(date, voterKey, env, session) {
  const aggregate = await env.DB.prepare(
    "SELECT rating, COUNT(*) AS vote_count FROM meal_ratings WHERE date = ? GROUP BY rating"
  ).bind(date).all();

  const counts = { "1": 0, "2": 0, "3": 0, "4": 0, "5": 0 };
  let total = 0;
  let weightedTotal = 0;

  for (const row of aggregate.results || []) {
    const rating = Number(row.rating);
    const count = Math.max(0, Number(row.vote_count) || 0);
    if (rating < 1 || rating > 5) continue;
    counts[String(rating)] = count;
    total += count;
    weightedTotal += rating * count;
  }

  let myRating = null;
  if (voterKey) {
    const personal = await env.DB.prepare(
      "SELECT rating FROM meal_ratings WHERE date = ? AND voter_key = ? LIMIT 1"
    ).bind(date, voterKey).first();
    if (personal) myRating = Number(personal.rating);
  }

  return json({
    ok: true,
    date,
    counts,
    total,
    average: total ? Math.round((weightedTotal / total) * 10) / 10 : null,
    myRating,
    canVote: isVerifiedStudent(session) && date === dateParam(kstToday()),
    requiresLogin: !session,
    requiresStudentVerification: !!session && !isVerifiedStudent(session),
    csrf: session?.csrf || null
  });
}

async function handleMealRating(request, url, env) {
  if (!env.DB) {
    return json({ ok: false, error: "맛 평가 저장소가 아직 연결되지 않았어요." }, 503);
  }

  if (request.method === "GET") {
    const date = url.searchParams.get("date") || "";
    if (!validMealRatingDate(date)) {
      return json({ ok: false, error: "날짜 형식이 올바르지 않아요." }, 400);
    }

    const session = await memberSession(request, env);
    const voterKey = session ? memberRatingKey(session.id) : null;
    return readMealRatingSummary(date, voterKey, env, session);
  }

  if (request.method === "POST") {
    const session = await memberSession(request, env);
    if (!session) return json({ok: false, error: "로그인 후 평가할 수 있어요."}, 401);
    if (!sessionCsrfValid(request, session)) return json({ok: false, error: "페이지를 새로고침한 후 다시 평가해 주세요."}, 403);
    if (!isVerifiedStudent(session)) return json({ok: false, error: "학생 인증 후 평가할 수 있어요.", code: "STUDENT_VERIFICATION_REQUIRED"}, 403);
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) return json({ok: false, error: "허용되지 않은 요청 출처예요."}, 403);
    if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return json({ok: false, error: "JSON 형식으로 요청해 주세요."}, 415);
    }
    if (!env.RATING_IP_LIMITER || !env.RATING_VOTER_LIMITER) {
      throw new HttpError("RATE_LIMIT_UNAVAILABLE", "평가 요청을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.", 503);
    }
    const ip = request.headers.get("CF-Connecting-IP") || "local";
    const ipLimit = await env.RATING_IP_LIMITER.limit({key: `meal-rating:${ip}`});
    if (!ipLimit.success) return json({ok: false, error: "평가 요청이 많아요. 잠시 후 다시 시도해 주세요."}, 429, {"Retry-After": "60"});
    const bytes = await readBounded(request, 2048, {request: true});
    let body;
    try { body = JSON.parse(new TextDecoder().decode(bytes)); } catch { body = null; }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json({ ok: false, error: "평가 요청 형식이 올바르지 않아요." }, 400);
    }

    const date = typeof body.date === "string" ? body.date : "";
    const rating = body.rating;

    if (!validMealRatingDate(date)) {
      return json({ ok: false, error: "날짜 형식이 올바르지 않아요." }, 400);
    }
    // null withdraws the member's rating for the day.
    if (rating !== null && (typeof rating !== "number" || !Number.isInteger(rating) || rating < 1 || rating > 5)) {
      return json({ ok: false, error: "평가 등급이 올바르지 않아요." }, 400);
    }

    if (date !== dateParam(kstToday())) return json({ok: false, error: "오늘 급식에만 평가를 등록할 수 있어요."}, 403);
    const voterKey = memberRatingKey(session.id);
    const voterLimit = await env.RATING_VOTER_LIMITER.limit({key: `${date}:${voterKey}`});
    if (!voterLimit.success) return json({ok: false, error: "평가를 너무 자주 바꾸고 있어요. 잠시 후 다시 시도해 주세요."}, 429, {"Retry-After": "60"});
    if (rating === null) {
      await env.DB.prepare("DELETE FROM meal_ratings WHERE date = ? AND voter_key = ?").bind(date, voterKey).run();
      return readMealRatingSummary(date, voterKey, env, session);
    }
    const mealUrl = new URL(url);
    mealUrl.searchParams.set("date", date);
    const meal = await (await handleMeal(mealUrl, env)).json();
    if (!meal.available) return json({ok: false, error: "급식이 등록된 날짜에만 평가할 수 있어요."}, 422);

    await env.DB.prepare(
      "INSERT INTO meal_ratings (date, voter_key, rating) VALUES (?, ?, ?) " +
      "ON CONFLICT(date, voter_key) DO UPDATE SET rating = excluded.rating, updated_at = CURRENT_TIMESTAMP"
    ).bind(date, voterKey, rating).run();

    return readMealRatingSummary(date, voterKey, env, session);
  }

  return json({ ok: false, error: "지원하지 않는 요청 방식이에요." }, 405, {
    Allow: "GET, POST"
  });
}

// Every minute: fetch this and next week from Comcigan and NEIS so visitors only read storage.
async function refreshStoredTimetables(env) {
  const schoolCode = configuredSchoolCode(env), store = env.TIMETABLE_CACHE;
  if (!schoolCode || !store) return;
  const results = await Promise.allSettled([0, 1].flatMap(weekNum => [
    fetchComciganWeekLive(weekNum, schoolCode).then(data => data.school.code === schoolCode ? {section: `comcigan-${schoolCode}`, monday: weekMonday(weekNum), data} : null),
    fetchExamDates(weekMonday(weekNum), env).then(data => ({section: "exams", monday: weekMonday(weekNum), data}))
  ]));
  // A failed source keeps its earlier piece; its time stops moving, so readers fall back after a while.
  const pieces = results.flatMap(result => result.status === "fulfilled" && result.value ? [result.value] : []);
  if (pieces.length) await writeStore(store, pieces);
}

export default {
  async scheduled(event,env,ctx) {
    ctx.waitUntil(refreshStoredTimetables(env));
    // Cleanup keeps its old five-minute pace while the timetable refresh runs every minute.
    const db=env.AUTH_DB; if(!db||new Date(event.scheduledTime).getUTCMinutes()%5)return; const now=Date.now();
    await db.batch([db.prepare("DELETE FROM member_sessions WHERE expires_at<=? OR (persistent=0 AND last_seen<=?)").bind(now,now-7200000),db.prepare("DELETE FROM auth_attempts WHERE expires_at<=?").bind(now),db.prepare("DELETE FROM auth_tokens WHERE expires_at<=?").bind(now),db.prepare("DELETE FROM members WHERE email_verified=0 AND created_at<=?").bind(now-86400000),db.prepare("DELETE FROM admin_sessions WHERE expires_at<=? OR last_seen<=?").bind(now,now-900000),db.prepare("DELETE FROM admin_audit WHERE created_at<?").bind(now-7776000000)]);
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const requestId = crypto.randomUUID();
    const started = Date.now();
    const isApi = url.pathname.startsWith("/api/");
    let response;
    try {
      if ((url.hostname === "ygmhelper.xyz" && url.protocol === "http:") || url.hostname === "www.ygmhelper.xyz") {
        url.protocol = "https:";
        url.hostname = "ygmhelper.xyz";
        response = new Response(null, {status: 308, headers: {Location: url.href, ...SECURITY_HEADERS}});
      } else if (isApi && url.pathname.startsWith("/api/admin/")) {
        response = await adminHandler(request, env);
      } else if (isApi && url.pathname.startsWith("/api/auth/")) {
        response = await authHandler(request, env, ctx);
      } else if (isApi) {
        const rating = url.pathname === "/api/meal-rating";
        const paths = ["/api/meal", "/api/timetable", "/api/meal-rating", "/api/teacher-timetable"];
        const allowed = rating ? ["GET", "HEAD", "POST"] : ["GET", "HEAD"];
        if (!paths.includes(url.pathname)) {
          response = json({ok: false, error: "API 경로를 찾을 수 없어요."}, 404);
        } else if (!allowed.includes(request.method)) {
          response = json({ok: false, error: "지원하지 않는 요청 방식이에요."}, 405, {Allow: allowed.join(", ")});
        } else {
          const effectiveRequest = request.method === "HEAD" ? new Request(request, {method: "GET"}) : request;
          if (rating) response = await handleMealRating(effectiveRequest, url, env);
          else if (url.pathname === "/api/meal") response = await handleMeal(url, env);
          else if (url.pathname === "/api/teacher-timetable") {
            const session=await memberSession(request,env);
            response=!session?json({ok:false,error:'로그인 후 이용해 주세요.'},401):!isVerifiedStudent(session)?json({ok:false,error:'학생 인증 후 이용할 수 있어요.'},403):await handleTeacherTimetable(url,{...env,TIMETABLE_KEEP:session.persistent===1},ctx);
          }
          else {
            const session = await memberSession(request, env);
            // "Keep me signed in" devices may keep the last timetable to show it at once next time.
            const timetableEnv = {...env, TEACHER_NAMES_VERIFIED: isVerifiedStudent(session), TIMETABLE_KEEP: session?.persistent === 1};
            if (env.MEMBERSHIP_ENABLED === "true" && !session) response = await publicTimetable(url, env);
            else response = await handleTimetable(url, timetableEnv, ctx);
          }
        }
      } else {
        response = await env.ASSETS.fetch(request);
      }
    } catch (error) {
      const known = error instanceof HttpError || error instanceof NeisError;
      const status = known ? error.status : 500;
      const upstream = url.pathname === "/api/meal-rating" ? "ratings" : url.pathname === "/api/meal" ? "neis" : "comcigan";
      console[status >= 500 ? "error" : "warn"](JSON.stringify({event: "api_error", requestId, path: url.pathname, upstream, status, code: known ? error.code : "INTERNAL_ERROR"}));
      response = json({ok: false, error: known ? error.message : "요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.", requestId}, status);
    }
    if (isApi) {
      console.log(JSON.stringify({event: "api_request", requestId, path: url.pathname, method: request.method, status: response.status, durationMs: Date.now() - started}));
    }
    const headers = new Headers(response.headers);
    for (const [key, value] of Object.entries(SECURITY_HEADERS)) headers.set(key, value);
    headers.set("X-Request-Id", requestId);
    return new Response(request.method === "HEAD" ? null : response.body, {status: response.status, statusText: response.statusText, headers});
  }
};
