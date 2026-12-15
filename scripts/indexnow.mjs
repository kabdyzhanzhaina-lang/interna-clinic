/**
 * IndexNow (Яндекс, Bing): отправляет все адреса из dist/sitemap-0.xml одним POST-запросом.
 * Ключ лежит в public/<ключ>.txt и после деплоя доступен по https://internaclinic.kz/<ключ>.txt.
 * ЗАПУСКАТЬ ТОЛЬКО ПОСЛЕ ПЕРЕЕЗДА домена на новый сайт и деплоя:  npm run build && npm run indexnow
 * Без запроса: node scripts/indexnow.mjs --dry
 */
import fs from 'node:fs';

const HOST = 'internaclinic.kz';
const KEY = 'a8a35ae2d74c7808ec6e1aa777f57de8';
const ENDPOINT = 'https://yandex.com/indexnow';
const SITEMAP = 'dist/sitemap-0.xml';

if (!fs.existsSync(SITEMAP)) { console.error('[indexnow] нет ' + SITEMAP + ' — сначала npm run build'); process.exit(1); }
const urlList = [...fs.readFileSync(SITEMAP, 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim().replace(/&amp;/g, '&'));
if (!urlList.length) { console.error('[indexnow] в sitemap нет адресов'); process.exit(1); }
const body = { host: HOST, key: KEY, keyLocation: `https://${HOST}/${KEY}.txt`, urlList };
console.log(`[indexnow] адресов: ${urlList.length}, ключ: ${body.keyLocation}`);
if (process.argv.includes('--dry')) { console.log('[indexnow] --dry: запрос не отправлен'); process.exit(0); }

const res = await fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(body) });
console.log(`[indexnow] ответ: ${res.status} ${res.statusText}`);
// 200 — принято, 202 — принято, ключ проверится позже; 400/403/422/429 — ошибка (формат, ключ, адреса не с этого хоста, лимит)
if (!res.ok && res.status !== 202) { console.error(await res.text()); process.exit(1); }
