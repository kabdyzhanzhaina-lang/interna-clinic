// Постобработка сборки: к каждой ссылке на /images/… добавляет ?v=<отпечаток файла>.
// Картинки отдаются с Cache-Control immutable на год (vercel.json), а при замене фото имя файла
// не меняется — без отпечатка браузер продолжал бы показывать старую версию.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const walk = (dir) => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = walk('dist').filter((f) => /\.(html|css|js|json)$/.test(f) && !f.startsWith(join('dist', 'images')));

const hashes = new Map();
const version = (path) => {
  if (!hashes.has(path)) {
    const file = join('dist', 'images', path);
    hashes.set(path, existsSync(file) ? createHash('md5').update(readFileSync(file)).digest('hex').slice(0, 8) : null);
  }
  return hashes.get(path);
};

let n = 0;
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  const out = src.replace(/\/images\/([\w./-]+?\.(?:webp|jpe?g|png|svg|gif|avif))(?![\w?])/g, (m, path) => {
    const v = version(path);
    return v ? `${m}?v=${v}` : m;
  });
  if (out !== src) { writeFileSync(f, out); n++; }
}
console.log(`[version-images] отпечатки у ${[...hashes.values()].filter(Boolean).length} картинок в ${n} файлах`);
