// Fails when the site ships code or files that nothing uses: CSS classes, CSS variables, keyframes,
// JS functions, image and font files. Runs in `npm run verify`, so CI catches leftovers when a change lands.
import {readFileSync, readdirSync, statSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const walk = dir => readdirSync(dir).flatMap(name => {
  const file = path.join(dir, name);
  return statSync(file).isDirectory() ? walk(file) : [file];
});
const read = file => readFileSync(file, 'utf8');
const rel = file => path.relative(root, file).replaceAll('\\', '/');

const publicFiles = walk(path.join(root, 'public'));
const cssFiles = publicFiles.filter(f => f.endsWith('.css'));
const pageFiles = publicFiles.filter(f => /\.(html|js|webmanifest)$/.test(f));
const serverFiles = walk(path.join(root, 'src')).filter(f => f.endsWith('.js'));
const testFiles = walk(path.join(root, 'tests'));

// Classes that scripts build by joining strings, so their full name never appears in the source.
const DYNAMIC_CLASSES = new Map([
  ['is-success', 'status lines add "is-" + tone (verify-code.js, account-marketing.js)'],
]);
// Files browsers, the manifest and our emails ask for by fixed path, without a link in our pages.
const CONVENTIONAL_FILES = new Set(['public/favicon.ico', 'public/apple-touch-icon.png', 'public/img/app-poster.jpg']);

const stripComments = text => text.replace(/\/\*[\s\S]*?\*\//g, '');
const stripStrings = text => text.replace(/url\([^)]*\)|"[^"]*"|'[^']*'/g, '""');
// A class name ends at anything that cannot be part of it, such as `${` in "calendar-day${…}".
// A JS name can contain `$`, so `$` counts as part of it there.
const escape = name => name.replace(/[$-]/g, m => '\\' + m);
const count = (text, name) => text.match(new RegExp(`(?<![\\w-])${escape(name)}(?![\\w-])`, 'g'))?.length || 0;
const countJs = (text, name) => text.match(new RegExp(`(?<![\\w$])${escape(name)}(?![\\w$])`, 'g'))?.length || 0;

const pageText = pageFiles.map(read).join('\n');
const cssText = cssFiles.map(f => stripComments(read(f))).join('\n');
const problems = [];

// CSS classes used by no page or script.
for (const file of cssFiles) {
  const css = stripStrings(stripComments(read(file)));
  const classes = new Set([...css.matchAll(/\.(-?[a-zA-Z_][\w-]*)/g)].map(m => m[1]));
  for (const name of classes) {
    if (!DYNAMIC_CLASSES.has(name) && !count(pageText, name)) problems.push(`unused CSS class .${name} (${rel(file)})`);
  }
}

// Keyframes no animation refers to.
const withoutKeyframeNames = cssText.replace(/@keyframes\s+[\w-]+/g, '');
for (const [, name] of cssText.matchAll(/@keyframes\s+([\w-]+)/g)) {
  if (!count(withoutKeyframeNames, name) && !count(pageText, name)) problems.push(`unused keyframes ${name}`);
}

// CSS variables that are defined but never read.
for (const name of new Set([...cssText.matchAll(/(--[\w-]+)\s*:/g)].map(m => m[1]))) {
  if (!cssText.includes(`var(${name}`) && !pageText.includes(name)) problems.push(`unused CSS variable ${name}`);
}

// Functions declared in site or server code that nothing calls (tests count as callers).
const allCode = [...pageFiles, ...serverFiles, ...testFiles].map(read).join('\n');
for (const file of [...pageFiles, ...serverFiles].filter(f => f.endsWith('.js'))) {
  for (const [, name] of read(file).matchAll(/\bfunction\s+([A-Za-z_$][\w$]*)/g)) {
    if (countJs(allCode, name) <= 1) problems.push(`unused function ${name} (${rel(file)})`);
  }
}

// Images, icons and font files no page, stylesheet or manifest links to.
const linkText = pageText + cssText;
for (const file of publicFiles.filter(f => /\.(png|jpe?g|gif|webp|svg|ico|woff2)$/.test(f))) {
  const served = '/' + path.relative(path.join(root, 'public'), file).replaceAll('\\', '/');
  if (!CONVENTIONAL_FILES.has(rel(file)) && !linkText.includes(served)) problems.push(`unused file ${rel(file)}`);
}

if (problems.length) {
  console.error('Unused code or files (remove them in the change that stopped using them):\n  ' + problems.join('\n  '));
  process.exit(1);
}
console.log('check-unused: nothing unused');
