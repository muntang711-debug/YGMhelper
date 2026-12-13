import {createHash} from 'node:crypto';
import {cp, mkdir, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {brotliCompressSync, constants, gzipSync} from 'node:zlib';
import {build, transform} from 'esbuild';

const project = fileURLToPath(new URL('../', import.meta.url));
const source = path.join(project, 'public');
const output = path.join(project, '.generated', 'assets');
const bundles = path.join(output, 'bundles');

await rm(output, {recursive: true, force: true});
await cp(source, output, {recursive: true});
await mkdir(bundles, {recursive: true});

// Every page script is bundled, not only the home page's: modules the pages share (common.js and the
// rest) become shared chunks, every file gets a content hash so browsers keep it for a year, and the
// chunks each page imports are preloaded so an old phone never waits on a chain of module requests.
const pageScripts = new Set();
for (const file of await readdir(source)) {
  if (!file.endsWith('.html')) continue;
  for (const [, url] of (await readFile(path.join(source, file), 'utf8')).matchAll(/<script src="(\/js\/[^"?]+)(?:\?[^"]*)?" type="module">/g)) pageScripts.add(url);
}
const {metafile} = await build({
  absWorkingDir: project,
  entryPoints: [...pageScripts].map(url => 'public' + url),
  outdir: bundles,
  entryNames: '[name]-[hash]',
  chunkNames: 'chunk-[hash]',
  bundle: true,
  splitting: true,
  format: 'esm',
  minify: true,
  legalComments: 'linked',
  target: ['es2022'],
  metafile: true
});
const references = new Map();
const staticImports = new Map();
for (const [file, info] of Object.entries(metafile.outputs)) {
  const served = '/bundles/' + path.basename(file);
  if (info.entryPoint) references.set(info.entryPoint.replace(/^public/, ''), served);
  staticImports.set(served, info.imports.filter(i => i.kind === 'import-statement').map(i => '/bundles/' + path.basename(i.path)));
}
for (const url of pageScripts) if (!references.has(url)) throw new Error(`Bundle for ${url} is missing.`);
const preloadsFor = (scripts) => {
  const seen = new Set();
  const visit = url => { for (const next of staticImports.get(url) || []) if (!seen.has(next)) { seen.add(next); visit(next); } };
  scripts.forEach(visit);
  return [...seen].filter(url => !scripts.includes(url));
};

// Stylesheets are minified. Pretendard's @font-face rules go at the top of style.css, which every page
// loads right after them, so a page waits on one render-blocking stylesheet fewer.
const minifyCss = async code => (await transform(code, {loader: 'css', minify: true, legalComments: 'none'})).code;
const fontCssUrl = '/fonts/pretendard-1.3.9/pretendard.css';
const fontCss = await readFile(path.join(source, fontCssUrl), 'utf8');
for (const file of await readdir(path.join(source, 'css'))) {
  if (!file.endsWith('.css')) continue;
  let css = await readFile(path.join(source, 'css', file), 'utf8');
  if (file === 'style.css') css = fontCss + '\n' + css;
  const bytes = Buffer.from(await minifyCss(css));
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  const name = file.replace(/\.css$/, `-${hash}.css`);
  await writeFile(path.join(bundles, name), bytes);
  references.set('/css/' + file, '/bundles/' + name);
}

function sizes(bytes) {
  const br = brotliCompressSync(bytes, {params: {[constants.BROTLI_PARAM_QUALITY]: 4}}).length;
  return {br, gzip: gzipSync(bytes, {level: 6}).length};
}

for (const file of await readdir(source)) {
  if (!file.endsWith('.html')) continue;
  let html = (await readFile(path.join(source, file), 'utf8')).replace(
    /\b(?:href|src)="(\/(?:css|js)\/[^"?]+)(?:\?[^"#]*)?"/g,
    (match, url) => references.has(url) ? match.replace(/"[^"]*"/, `"${references.get(url)}"`) : match
  );
  if (html.includes(`href="${fontCssUrl}"`)) {
    if (!html.includes(`href="${references.get('/css/style.css')}"`)) throw new Error(`${file} loads Pretendard without style.css.`);
    html = html.replace(new RegExp(`\\s*<link rel="stylesheet" href="${fontCssUrl}">`), '');
  }
  // Pretendard's first file is needed on every page, so it starts loading with the stylesheet instead of
  // after it. The home page also fetches the rest of the common Hangul in the weights its menus (500) and
  // timetable subjects (600) use, so they never show in a fallback font first.
  if (html.includes(`href="${references.get('/css/style.css')}"`)) {
    const files = ['r0', 'm0', 'b0', ...(file === 'index.html' ? ['m1', 'b1'] : [])];
    const fonts = files.map(name => `<link rel="preload" href="/fonts/pretendard-1.3.9/${name}.woff2" as="font" type="font/woff2" crossorigin>`).join('');
    html = html.replace('</head>', `${fonts}\n</head>`);
  }
  const scripts = [...html.matchAll(/<script src="(\/bundles\/[^"]+)" type="module">/g)].map(m => m[1]);
  const preloads = preloadsFor(scripts).map(url => `<link rel="modulepreload" href="${url}">`).join('');
  if (preloads) html = html.replace('</head>', `${preloads}\n</head>`);
  const bytes = Buffer.from(html);
  const {br, gzip} = sizes(bytes);
  if (br > 14000 || gzip > 14000) throw new Error(`${file} exceeds the 14,000-byte compressed HTML budget (br ${br}, gzip ${gzip}).`);
  await writeFile(path.join(output, file), bytes);
  if (file === 'index.html') console.log(`Home HTML: ${br} B Brotli, ${gzip} B gzip (limit 14,000 B)`);
}

for (const file of await readdir(bundles)) {
  if (!file.endsWith('.js')) continue;
  const {br, gzip} = sizes(await readFile(path.join(bundles, file)));
  console.log(`${file}: ${br} B Brotli, ${gzip} B gzip`);
}
