// Home-page poster that announces the installable app. It waits until the page has loaded and the
// poster image is decoded, so it never delays the first paint. "설치하기" hands off to install.js
// through the ygm:open-install event; "오늘 하루 안 보기" hides it until the next KST day and
// "닫기" hides it for the rest of the browser session. It shows the same way in the installed app.
import {createSafeStorage, dateParam, kstToday} from './common.js';

const local = createSafeStorage(() => localStorage);
const session = createSafeStorage(() => sessionStorage);
const HIDE_DAY = 'ygmhelper-app-banner-hidden-on';
const HIDE_SESSION = 'ygmhelper-app-banner-closed';
const today = dateParam(kstToday());

if (local.getItem(HIDE_DAY) !== today && !session.getItem(HIDE_SESSION)) {
  const ready = document.readyState === 'complete' ? Promise.resolve() : new Promise(r => addEventListener('load', r, {once: true}));
  const poster = new Image();
  poster.src = '/img/app-poster.webp';
  document.documentElement.dataset.banner = 'pending';
  ready.then(() => poster.decode()).then(() => { showBanner(); if (!document.querySelector('.app-banner')) bannerDone(); }, bannerDone);
}

// The bottom-bar intro (bottom-bar.js) waits for this, so the poster always comes first.
function bannerDone() {
  delete document.documentElement.dataset.banner;
  document.dispatchEvent(new CustomEvent('ygm:banner-done'));
}

function showBanner() {
  if (document.querySelector('[aria-modal="true"]')) return;
  const app = document.querySelector('#app');
  const returnFocus = document.activeElement;
  const banner = document.createElement('div');
  banner.className = 'app-banner';
  banner.innerHTML = `
    <div class="app-banner-backdrop" data-banner-close></div>
    <section class="app-banner-dialog" role="dialog" aria-modal="true" aria-label="YGM헬퍼 앱 설치 안내" tabindex="-1">
      <img class="app-banner-poster" src="/img/app-poster.webp" width="720" height="900" alt="오늘 급식 뭐냐고 그만 물어봐도 돼요. 먼저 오른쪽 위 다운로드 아이콘을 눌러요. 안드로이드는 설치하기를 누르고, 아이폰은 공유를 누르고 홈 화면에 추가해요. 설치하면 홈 화면에 YGMhelper 아이콘이 생겨요.">
      <div class="app-banner-actions">
        <button class="app-banner-install" type="button" data-banner-install>앱 설치하기</button>
        <button class="app-banner-later" type="button" data-banner-today>오늘 하루 안 보기</button>
        <button class="app-banner-later" type="button" data-banner-close>닫기</button>
      </div>
    </section>`;

  let handingOff = false;
  const close = () => {
    if (banner.classList.contains('is-closing')) return;
    banner.classList.add('is-closing');
    const remove = () => {
      banner.remove();
      app.inert = false;
      document.body.classList.remove('modal-open');
      if (returnFocus?.isConnected) returnFocus.focus();
      if (!handingOff) bannerDone();
    };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) remove();
    else setTimeout(remove, 220); // matches dialog-pop-out (200ms) in style.css
  };

  banner.addEventListener('click', event => {
    if (event.target.closest('[data-banner-close]')) { session.setItem(HIDE_SESSION, '1'); close(); }
    else if (event.target.closest('[data-banner-today]')) { local.setItem(HIDE_DAY, today); close(); }
    else if (event.target.closest('[data-banner-install]')) {
      session.setItem(HIDE_SESSION, '1');
      handingOff = true;
      close();
      setTimeout(() => { document.dispatchEvent(new CustomEvent('ygm:open-install')); bannerDone(); }, 240);
    }
  });
  banner.addEventListener('keydown', event => {
    if (event.key === 'Escape') { session.setItem(HIDE_SESSION, '1'); close(); return; }
    if (event.key !== 'Tab') return;
    const buttons = [...banner.querySelectorAll('button')];
    const first = buttons[0], last = buttons.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });

  document.body.append(banner);
  document.body.classList.add('modal-open');
  app.inert = true;
  banner.querySelector('.app-banner-dialog').focus();
}
