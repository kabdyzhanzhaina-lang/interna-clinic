import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { REDIRECT_PATHS } from './src/lib/redirects.js';
import adminDevApi from './scripts/admin-dev-api.mjs';
import { readFileSync } from 'node:fs';

// SITE_URL задаётся в Vercel (Environment Variables); BASE_PATH остался для сборки под подпуть и обычно пуст.
// Локально и на своём домене — site по умолчанию, base = '/'.
const site = process.env.SITE_URL || 'https://internaclinic.kz';
const REDIRECT_SET = new Set(REDIRECT_PATHS.map((r) => r.replace(/^\/+|\/+$/g, '')));
// lastmod — только там, где есть настоящая дата: статьи (дата публикации или обновления). Остальным страницам lastmod не ставим
const ARTICLE_DATE = new Map(JSON.parse(readFileSync(new URL('./src/data/media.json', import.meta.url), 'utf8')).items.filter((a) => a.date).map((a) => [a.id, a.dateModified || a.date]));
const base = (process.env.BASE_PATH || '/').replace(/\/+$/, '') || '/';

export default defineConfig({
  // sitemap без заглушек-редиректов и без служебных страниц. Заглушки лежат ровно по старым путям Tilda — сравниваем путь целиком
  // (раньше сравнивали хвост, и /service/colonoscopy выпадал из sitemap из-за старого /colonoscopy)
  integrations: [sitemap({ i18n: { defaultLocale: 'ru', locales: { ru: 'ru-KZ', kk: 'kk-KZ' } }, filter: (page) => { const p = new URL(page).pathname.replace(/^\/+|\/+$/g, ''); return !REDIRECT_SET.has(p) && !/(^|\/)(404|admin)(\/|$)/.test(p); }, serialize: (item) => { const m = new URL(item.url).pathname.match(/^\/(?:kk\/)?article\/([^/]+)\/?$/); const d = m && ARTICLE_DATE.get(m[1]); if (d) item.lastmod = new Date(d).toISOString(); return item; } })],
  site,
  base,
  trailingSlash: 'ignore',
  i18n: {
    defaultLocale: 'ru',
    locales: ['ru', 'kk'],
    routing: { prefixDefaultLocale: false }
  },
  build: { format: 'directory' },
  vite: { plugins: [adminDevApi()], server: { allowedHosts: true }, preview: { allowedHosts: true } }
});
