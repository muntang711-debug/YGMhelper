// Usage: node shot.mjs <url> <out.png> <width> <height> <dpr> [proxyApiOrigin]
import {spawn} from 'node:child_process';
import {writeFile, mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
const [url, out, w, h, dpr, proxy] = process.argv.slice(2);
const profile = await mkdtemp(path.join(process.env.SCRATCH || tmpdir(), 'chrome-'));
const port = 9300 + Math.floor(Math.random() * 500);
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], {stdio: 'ignore'});
const sleep = ms => new Promise(r => setTimeout(r, ms));
let list;
for (let i = 0; i < 50; i++) { try { list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); if (list.some(t => t.type === 'page')) break; } catch {} await sleep(200); }
const ws = new WebSocket(list.find(t => t.type === 'page').webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
let id = 0; const pending = new Map();
const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({id: i, method, params})); });
ws.addEventListener('message', async ev => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg.result ?? msg.error); pending.delete(msg.id); return; }
  if (msg.method === 'Fetch.requestPaused') {
    const u = new URL(msg.params.request.url);
    const r = await fetch(proxy + u.pathname + u.search);
    const body = Buffer.from(await r.arrayBuffer()).toString('base64');
    send('Fetch.fulfillRequest', {requestId: msg.params.requestId, responseCode: r.status, responseHeaders: [{name: 'content-type', value: r.headers.get('content-type') || 'application/json'}], body});
  }
});
await send('Emulation.setDeviceMetricsOverride', {width: +w, height: +h, deviceScaleFactor: +dpr, mobile: +w < 600});
await send('Emulation.setEmulatedMedia', {features: [{name: 'prefers-color-scheme', value: 'light'}]});
if (proxy) await send('Fetch.enable', {patterns: [{urlPattern: '*/api/*'}]});
await send('Page.enable');
await send('Page.navigate', {url});
await sleep(proxy ? 9000 : 3000);
const shot = await send('Page.captureScreenshot', {format: 'png'});
await writeFile(out, Buffer.from(shot.data, 'base64'));
ws.close(); chrome.kill();
console.log('saved', out);
