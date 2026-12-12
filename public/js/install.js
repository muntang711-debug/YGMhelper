// "앱으로 설치" in the header: installs the site as an app (PWA).
// Chrome/Edge/Samsung fire beforeinstallprompt, so the dialog's button installs at once;
// iPhone and iPad only allow it from the share menu, so the dialog shows the steps instead.
// Other scripts (the visit banner) open the dialog with document.dispatchEvent(new CustomEvent('ygm:open-install')).
const root = document.documentElement;
const button = document.querySelector('#install-button');
const ua = navigator.userAgent;
const isIos = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isInApp = /KAKAOTALK|Instagram|NAVER|FBAN|FBAV|Line\//i.test(ua);
const isAndroid = /Android/.test(ua);
let deferred = null;

const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const markInstalled = () => { root.dataset.installed = 'true'; if (button) button.hidden = true; };
if (installed()) markInstalled();
else if (button) button.hidden = false;

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

addEventListener('beforeinstallprompt', event => { event.preventDefault(); deferred = event; });
addEventListener('appinstalled', () => { deferred = null; markInstalled(); closeDialog(); });

const shareIcon = '<svg class="install-inline-icon" viewBox="0 0 24 24" aria-label="공유"><path d="M12 15V3m0 0-4 4m4-4 4 4M7 10H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2h-1"/></svg>';

function guide() {
  if (installed()) return '이미 앱을 설치했어요. 지금 보고 있는 화면이 앱이에요.';
  if (isInApp) return '카카오톡 안에서는 설치가 안 돼요. <b>⋯</b> 메뉴에서 <b>다른 브라우저로 열기</b>를 눌러 주세요.';
  if (deferred) return '홈 화면에 추가해서 앱처럼 쓸 수 있어요.';
  if (isIos) return `공유 버튼 ${shareIcon}을 누르고 <b>홈 화면에 추가</b>를 눌러 주세요.`;
  if (isAndroid) return '오른쪽 위 <b>⋮</b> 메뉴에서 <b>홈 화면에 추가</b>를 눌러 주세요.';
  return '주소창 오른쪽 설치 아이콘이나 브라우저 메뉴의 <b>앱 설치</b>를 눌러 주세요.';
}

function closeDialog() {
  const modal = document.querySelector('.install-modal');
  if (!modal || modal.classList.contains('is-closing')) return;
  const finish = () => {
    modal.remove();
    document.querySelector('#app').inert = false;
    document.body.classList.remove('modal-open');
    if (modal._returnFocus?.isConnected) modal._returnFocus.focus();
  };
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return finish();
  modal.classList.add('is-closing');
  modal.querySelector('.allergen-dialog').classList.add('is-closing');
  modal.querySelector('.allergen-backdrop').classList.add('is-closing');
  // Matches the 200ms dialog-pop-out animation in style.css.
  setTimeout(finish, 220);
}

function openDialog() {
  if (document.querySelector('.install-modal')) return;
  const modal = document.createElement('div');
  modal.className = 'allergen-modal install-modal';
  modal.innerHTML = `
    <div class="allergen-backdrop" data-install-close></div>
    <section class="allergen-dialog install-dialog" role="dialog" aria-modal="true" aria-labelledby="install-title">
      <div class="allergen-header">
        <h2 id="install-title">앱으로 설치</h2>
        <button class="allergen-close" type="button" data-install-close aria-label="닫기"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
      </div>
      <p class="install-text">${guide()}</p>
      ${deferred && !isInApp ? '<button class="install-primary" type="button" data-install-now>설치하기</button>' : ''}
    </section>`;
  modal._returnFocus = document.activeElement;
  modal.addEventListener('click', async event => {
    if (event.target.closest('[data-install-close]')) closeDialog();
    if (event.target.closest('[data-install-now]') && deferred) {
      const prompt = deferred;
      deferred = null;
      prompt.prompt();
      if ((await prompt.userChoice).outcome === 'accepted') markInstalled();
      closeDialog();
    }
  });
  modal.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeDialog();
    if (event.key !== 'Tab') return;
    const focusable = [...modal.querySelectorAll('button')];
    const first = focusable[0], last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });
  document.body.append(modal);
  document.body.classList.add('modal-open');
  document.querySelector('#app').inert = true;
  (modal.querySelector('[data-install-now]') || modal.querySelector('.allergen-close')).focus();
}

button?.addEventListener('click', openDialog);
document.addEventListener('ygm:open-install', openDialog);
