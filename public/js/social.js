// Sign-in with other services: the round buttons on the sign-in and sign-up pages, the linked accounts on the
// account page and the results the server sends back in the address hash. auth.js shares the page's config
// and CSRF token through the "ygm:auth" event.
const NAMES = {kakao:'카카오',naver:'네이버',google:'구글',microsoft:'마이크로소프트',github:'깃허브',discord:'디스코드',steam:'스팀',epicgames:'에픽게임즈',roblox:'로블록스',battlenet:'배틀넷',facebook:'페이스북',pinterest:'핀터레스트',line:'라인',twitch:'트위치',kick:'킥',reddit:'레딧',gitlab:'깃랩',notion:'노션',dropbox:'드롭박스',zoom:'줌'};
const ORDER = Object.keys(NAMES);
const FIRST = 4;
const status = document.querySelector('#form-status');
const say = (text,tone='error') => {if(status){status.textContent=text;status.className=tone?'is-'+tone:'';}};
const icon = name => `<svg class="social-icon" viewBox="0 0 48 48" aria-hidden="true"><use href="/img/social.svg#${name}"/></svg>`;

// Results of the round trip, sent back as #social=<code>&p=<service>.
const result = new URLSearchParams(location.hash.slice(1));
const code = result.get('social'), returned = NAMES[result.get('p')] || '';
if (code && code !== 'social') history.replaceState(null, '', location.pathname + location.search);
const MESSAGES = {
  failed: `${returned} 로그인을 마치지 못했어요. 다시 시도해 주세요.`,
  expired: '시간이 지나 처음부터 다시 해야 해요.',
  busy: '요청이 많아요. 잠시 후 다시 시도해 주세요.',
  closed: '회원가입을 준비하고 있어요.',
  blocked: '현재 네트워크에서는 회원가입을 할 수 없어요.',
  'email-taken': '이 이메일로 가입한 계정이 있어요. 그 계정으로 로그인한 뒤 계정 관리에서 연결해 주세요.',
  'linked-elsewhere': `이 ${returned} 계정은 다른 회원에게 연결돼 있어요.`,
  already: `이미 다른 ${returned} 계정이 연결돼 있어요.`,
  mismatch: `이 계정에 연결된 ${returned} 계정으로 확인해 주세요.`
};

async function api(path, csrf, body) {
  const r = await fetch('/api/auth/' + path, {method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', headers: {'Content-Type': 'application/json', ...(csrf ? {'X-CSRF-Token': csrf} : {})}, ...(body ? {body: JSON.stringify(body)} : {})});
  const b = await r.json();
  if (!r.ok || !b.ok) throw Error(b.error || '요청을 처리하지 못했어요.');
  return b;
}
async function startSocial(name, csrf, body) {
  const {url} = await api(`oauth/${name}/start`, csrf, body);
  location.assign(url);
}

// A row of round buttons. More than five services show four and a "더 보기" button in the fifth place.
function buttonRow(names, mode, csrf, label) {
  const row = document.createElement('div');
  row.className = 'social-row';
  let busy = false;
  const make = name => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'social-button';
    button.setAttribute('aria-label', label(NAMES[name]));
    button.title = NAMES[name];
    button.innerHTML = icon(name);
    button.addEventListener('click', async () => {
      if (busy) return;
      busy = true; row.classList.add('is-leaving'); button.classList.add('is-chosen');
      const remember = document.querySelector('#remember')?.checked === true;
      const next = new URLSearchParams(location.search).get('next');
      try { await startSocial(name, csrf, {mode, remember, next}); }
      catch (e) { busy = false; row.classList.remove('is-leaving'); button.classList.remove('is-chosen'); say(e.message); }
    });
    return button;
  };
  const shown = names.length > FIRST + 1 ? names.slice(0, FIRST) : names;
  row.append(...shown.map(make));
  if (shown.length < names.length) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'social-button social-more';
    more.setAttribute('aria-label', '다른 계정 더 보기');
    more.setAttribute('aria-expanded', 'false');
    more.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18" cy="12" r="1.6"/></svg>';
    more.addEventListener('click', () => {
      const rest = names.slice(FIRST).map(make);
      rest.forEach((button, i) => { button.classList.add('is-new'); button.style.setProperty('--i', i); });
      more.replaceWith(...rest);
      rest[0].focus({preventScroll: true});
      requestAnimationFrame(() => requestAnimationFrame(() => rest.forEach(button => button.classList.remove('is-new'))));
    });
    row.append(more);
  }
  return row;
}
const sorted = list => ORDER.filter(name => list.includes(name));

function signInButtons(config, label) {
  const box = document.querySelector('#social-login');
  const names = sorted(config.social || []);
  if (!box || !names.length || config.passwordAuthAvailable === false) return;
  box.append(buttonRow(names, 'login', null, label));
  box.hidden = false;
}

// Account page: linked services with a "연결 해제" button, and buttons to link the rest.
function accountSection(config, csrf, links) {
  const section = document.querySelector('#social-account');
  const names = sorted(config.social || []);
  if (!section || (!names.length && !links.links.length)) return;
  const list = section.querySelector('.social-links');
  const linked = new Set(links.links.map(l => l.provider));
  let password = links.password;
  const render = () => {
    const free = names.filter(name => !linked.has(name));
    section.querySelector('.social-row')?.remove();
    section.querySelector('.social-empty').hidden = linked.size > 0;
    section.querySelector('.social-add').hidden = !free.length;
    if (free.length) section.querySelector('.social-add').after(buttonRow(free, 'link', csrf, name => `${name} 계정 연결`));
    list.querySelectorAll('.social-unlink').forEach(button => { button.hidden = !password && linked.size < 2; });
  };
  const row = link => {
    const li = document.createElement('li');
    li.innerHTML = `${icon(link.provider)}<span class="social-name"></span><button class="social-unlink" type="button">연결 해제</button>`;
    li.querySelector('.social-name').textContent = NAMES[link.provider] || link.provider;
    if (link.email) { const small = document.createElement('small'); small.textContent = link.email; li.querySelector('.social-name').append(small); }
    li.querySelector('.social-unlink').addEventListener('click', async event => {
      const button = event.currentTarget;
      if (button.getAttribute('aria-busy')) return;
      button.setAttribute('aria-busy', 'true');
      try {
        await api(`oauth/${link.provider}/unlink`, csrf, {});
        linked.delete(link.provider);
        li.addEventListener('transitionend', () => { li.remove(); render(); }, {once: true});
        li.style.height = li.offsetHeight + 'px';
        requestAnimationFrame(() => li.classList.add('is-leaving'));
      } catch (e) { button.removeAttribute('aria-busy'); say(e.message); }
    });
    return li;
  };
  list.append(...links.links.map(row));
  render();
  section.hidden = false;
}

document.addEventListener('ygm:auth', async ({detail: {config, csrf, page}}) => {
  if (code === 'linked') say(`${returned} 계정을 연결했어요.`, 'success');
  else if (MESSAGES[code] && returned !== undefined) say(MESSAGES[code]);
  if (code && code !== 'linked' && page === 'withdraw') document.querySelector('#withdraw-toggle[aria-expanded="false"]')?.click();
  if (page === 'login') signInButtons(config, name => `${name}로 로그인`);
  if (page === 'signup') signInButtons(config, name => `${name}로 가입`);
  if (page === 'account' || page === 'withdraw') {
    try {
      const links = await api('oauth/links');
      // Accounts that joined without an email from the service have nowhere to receive news.
      if (page === 'account') { accountSection(config, csrf, links); if (!links.email) document.querySelector('.marketing-account')?.remove(); }
      // Without a password, deleting the account is confirmed by signing in to a linked service again.
      else if (!links.password && links.links.length) document.dispatchEvent(new CustomEvent('ygm:social-delete', {detail: links.links[0].provider}));
    } catch (e) { say(e.message); }
  }
});
// Sign-up after a first sign-in with a service: the service account shows where the email field was.
document.addEventListener('ygm:social-signup', ({detail: pending}) => {
  const field = document.createElement('div');
  field.className = 'social-account';
  field.innerHTML = `<span>연결할 계정</span><div>${icon(pending.provider)}<strong></strong></div>`;
  field.querySelector('strong').textContent = NAMES[pending.provider] || pending.provider;
  if (pending.email) { const small = document.createElement('small'); small.textContent = pending.email; field.querySelector('strong').append(small); }
  document.querySelector('#username').closest('.auth-field').before(field);
  // Without an email from the service there is nowhere to send news, so that choice goes away.
  if (!pending.email) { const marketing = document.querySelector('input[name="marketing"]'); marketing.closest('.check-label').remove(); document.querySelector('#marketing-notice').remove(); }
});
