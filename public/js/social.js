// Sign-in with other services: the round buttons on the sign-in and sign-up pages, the service name on the
// account page and the results the server sends back in the address hash. auth.js shares the page's config
// and CSRF token through the "ygm:auth" event.
const NAMES = {kakao:'카카오',naver:'네이버',google:'구글',microsoft:'마이크로소프트',github:'깃허브',discord:'디스코드',steam:'스팀',epicgames:'에픽게임즈',roblox:'로블록스',battlenet:'배틀넷',facebook:'페이스북',pinterest:'핀터레스트',line:'라인',twitch:'트위치',kick:'킥',reddit:'레딧',gitlab:'깃랩',notion:'노션',dropbox:'드롭박스',zoom:'줌'};
const ORDER = Object.keys(NAMES);
// 받침이 있으면 '으로', 없거나 ㄹ 받침이면 '로'.
const ro = word => {const t = (word.charCodeAt(word.length - 1) - 0xAC00) % 28; return word + (t > 0 && t !== 8 ? '으로' : '로');};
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
  'email-taken': '이 이메일로 가입한 계정이 있어요. 아이디로 로그인해 주세요.',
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
  const make = name => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'social-button';
    button.setAttribute('aria-label', label(NAMES[name]));
    button.title = NAMES[name];
    button.innerHTML = icon(name);
    button.addEventListener('click', () => {
      const remember = document.querySelector('#remember')?.checked === true;
      const next = new URLSearchParams(location.search).get('next');
      startSocial(name, csrf, {mode, remember, next}).catch(e => say(e.message));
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

document.addEventListener('ygm:auth', async ({detail: {config, csrf, page}}) => {
  if (MESSAGES[code] && returned !== undefined) say(MESSAGES[code]);
  if (code && page === 'withdraw') document.querySelector('#withdraw-toggle[aria-expanded="false"]')?.click();
  if (page === 'login') signInButtons(config, name => `${ro(name)} 로그인`);
  if (page === 'signup') signInButtons(config, name => `${ro(name)} 가입`);
  if (page === 'account' || page === 'withdraw') {
    try {
      const links = await api('oauth/links');
      // An account made with a service shows the service's name; its username was never chosen by anyone.
      if (page === 'account') {
        if (!links.password && links.links.length) document.querySelector('#account-user').textContent = `${NAMES[links.links[0].provider] || links.links[0].provider} 회원님`;
        // Accounts that joined without an email from the service have nowhere to receive news.
        if (!links.email) document.querySelector('.marketing-account')?.remove();
      }
      // Without a password, deleting the account is confirmed by signing in to that service again.
      else if (!links.password && links.links.length) document.dispatchEvent(new CustomEvent('ygm:social-delete', {detail: links.links[0].provider}));
    } catch (e) { say(e.message); }
  }
});
// Sign-up after a first sign-in with a service: the service account shows where the email field was.
document.addEventListener('ygm:social-signup', ({detail: pending}) => {
  const field = document.createElement('div');
  field.className = 'social-account';
  field.innerHTML = `<span>가입할 계정</span><div>${icon(pending.provider)}<strong></strong></div>`;
  field.querySelector('strong').textContent = NAMES[pending.provider] || pending.provider;
  if (pending.email) { const small = document.createElement('small'); small.textContent = pending.email; field.querySelector('strong').append(small); }
  document.querySelector('.auth-consents').before(field);
  // Without an email from the service there is nowhere to send news, so that choice goes away.
  if (!pending.email) { const marketing = document.querySelector('input[name="marketing"]'); marketing.closest('.check-label').remove(); document.querySelector('#marketing-notice').remove(); }
});
