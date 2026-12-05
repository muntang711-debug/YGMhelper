import {createSafeStorage, reloadKeepingView, takeKeptView} from './common.js';
const storage = createSafeStorage(() => localStorage);
const media = matchMedia('(prefers-color-scheme: dark)');
const apply = theme => { document.documentElement.dataset.theme = theme; };
const saved = storage.getItem('ygmhelper-theme');
apply(saved === 'light' || saved === 'dark' ? saved : media.matches ? 'dark' : 'light');
// Put back what the visitor had typed before the theme reload.
takeKeptView();
// The new theme is saved and the page reloads into it, keeping what the visitor was doing.
document.querySelector('#theme-toggle')?.addEventListener('click', () => {
  storage.setItem('ygmhelper-theme', document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  reloadKeepingView();
});
media.addEventListener?.('change', () => {
  if (!storage.getItem('ygmhelper-theme')) apply(media.matches ? 'dark' : 'light');
});
