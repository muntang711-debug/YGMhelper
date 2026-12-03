// Brand images are made by hand, not by the build. To redo them (needs Chrome and the dev server on :8787):
//   node scripts/brand/shot.mjs http://localhost:8787/ scripts/brand/app.png 390 844 3 https://ygmhelper.xyz
//   node scripts/brand/shot.mjs file:///<repo>/scripts/brand/og.html scripts/brand/og@2x.png 1200 630 2
//   node scripts/brand/export.mjs <repo> scripts/brand
// sharp comes in through wrangler's miniflare dependency.
import {createRequire} from 'node:module';
import {readFile, writeFile} from 'node:fs/promises';
const [root, dir] = process.argv.slice(2);
const require = createRequire(root + '/node_modules/miniflare/package.json');
const sharp = require('sharp');
const pub = root + '/public';
const icon = await readFile(pub + '/favicon.svg');
const square = Buffer.from(icon.toString().replace('rx="116"', 'rx="0"'));
const safe = Buffer.from(square.toString().replace(/(<path[^>]*\/>\s*<circle[^>]*\/>)/,'<g transform="translate(256 256) scale(.8) translate(-256 -256)">$1</g>'));
const png = (svg, size) => sharp(svg, {density: 72 * size / 512 * 2}).resize(size, size).png({compressionLevel: 9}).toBuffer();
await writeFile(pub + '/apple-touch-icon.png', await png(square, 180));
await writeFile(pub + '/icon-192.png', await png(icon, 192));
await writeFile(pub + '/icon-512.png', await png(icon, 512));
await writeFile(pub + '/icon-maskable-512.png', await png(safe, 512));
const p32 = await png(icon, 32), p16 = await png(icon, 16);
// ICO with 16 and 32px PNG entries
const entries = [[16, p16], [32, p32]];
const head = Buffer.alloc(6 + 16 * entries.length);
head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(entries.length, 4);
let offset = head.length;
entries.forEach(([s, b], i) => { const o = 6 + i * 16; head.writeUInt8(s, o); head.writeUInt8(s, o + 1); head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(b.length, o + 8); head.writeUInt32LE(offset, o + 12); offset += b.length; });
await writeFile(pub + '/favicon.ico', Buffer.concat([head, p16, p32]));
await writeFile(pub + '/og-image.png', await sharp(dir + '/og@2x.png').resize(1200, 630).png({compressionLevel: 9}).toBuffer());
console.log('ok');
