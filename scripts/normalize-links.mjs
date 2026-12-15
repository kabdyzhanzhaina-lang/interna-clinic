/**
 * Постобработка dist: внутренние ссылки без завершающего слэша → со слэшем.
 * На Vercel включён trailingSlash, поэтому `/about` даёт лишний 308 на `/about/`.
 *   href="/about"        → href="/about/"
 *   href="/about#equip"  → href="/about/#equip"
 *   href="/media?t=video"→ href="/media/?t=video"
 * Правится только если в dist есть каталог с index.html. Не трогаем: адреса с расширением (/favicon.png),
 * якоря «#…», внешние и протокол-относительные ссылки, tel:/mailto:. То же для поля `u` в search.json.
 * Запуск: node scripts/normalize-links.mjs (в npm run build — после apply-kk, до apply-base)
 */
import fs from 'node:fs';
import path from 'node:path';

const DIST = 'dist';
if (!fs.existsSync(DIST)) { console.log('[links] dist нет — пропускаем'); process.exit(0); }
const walk = (d) => fs.readdirSync(d).flatMap((f) => { const p = path.join(d, f); return fs.statSync(p).isDirectory() ? walk(p) : [p]; });
const cache = new Map();
const hasDir = (p) => { if (!cache.has(p)) cache.set(p, fs.existsSync(path.join(DIST, p, 'index.html'))); return cache.get(p); };

export const fix = (v) => {
  if (!v.startsWith('/') || v.startsWith('//')) return v;
  const m = v.match(/^([^?#]*)(.*)$/); const p = m[1], tail = m[2];
  if (!p || p.endsWith('/') || /\.[a-z0-9]+$/i.test(p.split('/').pop())) return v;
  return hasDir(p) ? p + '/' + tail : v;
};

let files = 0, changed = 0;
for (const f of walk(DIST).filter((x) => x.endsWith('.html'))) {
  const src = fs.readFileSync(f, 'utf8');
  const out = src.replace(/(\shref=")(\/[^"]*)(")/g, (all, a, v, c) => { const n = fix(v.replace(/&amp;/g, '&')); if (n === v.replace(/&amp;/g, '&')) return all; changed++; return a + n.replace(/&/g, '&amp;') + c; });
  if (out !== src) { fs.writeFileSync(f, out); files++; }
}
for (const f of ['dist/search.json', 'dist/kk/search.json']) {
  if (!fs.existsSync(f)) continue;
  const idx = JSON.parse(fs.readFileSync(f, 'utf8'));
  for (const it of idx) if (it.u) { const n = fix(it.u); if (n !== it.u) { it.u = n; changed++; } }
  fs.writeFileSync(f, JSON.stringify(idx));
}
console.log(`[links] нормализовано ссылок: ${changed}, файлов html изменено: ${files}`);
