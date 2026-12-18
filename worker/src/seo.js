/* ───────── SEO-сторож ─────────
 * 1. Техника (без доступов): каждые 15 минут — robots.txt, главная (noindex, canonical), www → основной адрес;
 *    плюс понемногу обходим все страницы из карты сайта: ответ 200, нет noindex, canonical на себя, title, description, h1.
 * 2. Google Search Console (секрет GSC_KEY — JSON-ключ сервисного аккаунта с доступом к ресурсу): клики и позиции,
 *    падение трафика, индексация ключевых страниц, раз в неделю — что улучшить.
 * 3. Яндекс Вебмастер (секрет YA_TOKEN — OAuth-токен): ИКС, страницы в поиске, проблемы сайта, запросы почти в топе.
 * Критичное — сразу в Telegram (и «исправлено», когда прошло), остальное — в сводке и по командам /seo и /tips.
 */
const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const plural = (n, a, b, c) => { const m = n % 10, h = n % 100; return m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 12 || h > 14) ? b : c; };
const fmt = (n) => Math.round(n).toLocaleString('ru-RU').replace(/,/g, ' ');
const sign = (n) => (n > 0 ? '+' : n < 0 ? '−' : '±') + Math.abs(n) + '%';
const pct = (a, b) => (b ? Math.round(((a - b) / b) * 100) : 0);
const get = (env, k) => env.SETTINGS.get(k, 'json');
const put = (env, k, v) => env.SETTINGS.put(k, JSON.stringify(v));
const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const UA = 'Mozilla/5.0 (compatible; InternaSEOMonitor/1.0)';

export const seoBase = (env) => (env.SEO_SITE || 'https://internaclinic.kz').replace(/\/$/, '');
const gscSite = (env) => env.GSC_SITE || seoBase(env) + '/';
const pathOf = (u) => { try { const x = new URL(u); return x.pathname + x.search; } catch (_) { return u; } };
// страницы, за индексацией которых следим в Google (самые посещаемые по Search Console)
const KEY_PAGES = ['/', '/checkup/', '/doctors/', '/contacts/', '/prices/', '/service/fibroscan/', '/service/gastro/', '/service/colonoscopy/', '/service/fgds/', '/kk/'];

/* ── учёт проблем: новое критичное — сразу в Telegram, исчезнувшее — «исправлено» ── */
async function syncIssues(env, scope, found, send, confirm = 1) {
  const all = (await get(env, 'seo:issues')) || {}, now = Date.now(), fresh = [], fixed = [];
  const ids = new Set(found.map((f) => f.id));
  for (const [id, x] of Object.entries(all)) if (id.startsWith(scope) && !ids.has(id)) { if (x.a) fixed.push(x.t); delete all[id]; }
  for (const f of found) {
    const x = all[f.id] || { f: now, n: 0 };
    x.t = f.text; x.s = f.sev; x.n++;
    if (f.sev === 'crit' && !x.a && x.n >= confirm) { x.a = now; fresh.push(f.text); }
    all[f.id] = x;
  }
  const before = JSON.stringify((await get(env, 'seo:issues')) || {});
  if (JSON.stringify(all) !== before) await put(env, 'seo:issues', all);
  const list = (a) => a.slice(0, 10).map((t) => '• ' + t).join('\n') + (a.length > 10 ? `\n…и ещё ${a.length - 10}` : '');
  if (fresh.length) await send(`🚨 <b>SEO: проблема на сайте</b>\n${list(fresh)}\nЭто может стоить позиций в поиске — лучше исправить сегодня. Всё по SEO: /seo`);
  if (fixed.length) await send(`✅ <b>SEO: исправлено</b>\n${list(fixed)}`);
}

async function fetchText(url, manual) {
  const r = await fetch(url, { redirect: manual ? 'manual' : 'follow', headers: { 'user-agent': UA, 'cache-control': 'no-cache' } }).catch(() => null);
  if (!r) return { status: 0, text: '', headers: new Headers() };
  const text = r.status === 200 ? (await r.text().catch(() => '')).slice(0, 200000) : (await r.body?.cancel(), '');
  return { status: r.status, text, headers: r.headers, location: r.headers.get('location') || '' };
}
// разбор страницы: только то, что важно для поиска
function parsePage(html, headers) {
  const head = html.slice(0, Math.max(0, html.indexOf('</head>')) || 60000);
  const attr = (re) => { const m = head.match(re); return m ? m[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim() : null; };
  const robots = (attr(/<meta[^>]+name=["']robots["'][^>]*content=["']([^"']*)["']/i) || '') + ' ' + (headers.get('x-robots-tag') || '');
  let h1 = 0, i = -1; while ((i = html.indexOf('<h1', i + 1)) !== -1 && h1 < 5) if (/[\s>]/.test(html[i + 3])) h1++;
  return {
    title: attr(/<title[^>]*>([^<]*)<\/title>/i),
    desc: attr(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i),
    canon: attr(/<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']*)["']/i),
    noindex: /noindex/i.test(robots), h1,
  };
}

/* ── 1. каждые 15 минут: robots.txt, главная, www ── */
async function seoQuick(env, send) {
  const base = seoBase(env), host = new URL(base).hostname, found = [];
  const rb = await fetchText(base + '/robots.txt');
  if (rb.status !== 200) found.push({ id: 'quick:robots', sev: 'crit', text: `robots.txt не открывается (ответ ${rb.status || 'нет'})` });
  else {
    // группы User-agent: * / Googlebot / Yandex с «Disallow: /» — сайт закрыт от поиска
    let agents = [], closed = [], inRules = false;
    for (const raw of rb.text.split(/\r?\n/)) {
      const line = raw.replace(/#.*/, '').trim(); if (!line) continue;
      const [k, ...v] = line.split(':'), key = k.trim().toLowerCase(), val = v.join(':').trim();
      if (key === 'user-agent') { if (inRules) { agents = []; inRules = false; } agents.push(val.toLowerCase()); }
      else { inRules = true; if (key === 'disallow' && val === '/') closed.push(...agents.filter((a) => ['*', 'googlebot', 'yandex'].includes(a))); }
    }
    if (closed.length) found.push({ id: 'quick:robots-closed', sev: 'crit', text: `robots.txt закрывает весь сайт от поиска (Disallow: / для ${[...new Set(closed)].join(', ')})` });
    if (!/^\s*sitemap:/im.test(rb.text)) found.push({ id: 'quick:robots-sitemap', sev: 'warn', text: 'в robots.txt нет ссылки на карту сайта (Sitemap:)' });
  }
  const home = await fetchText(base + '/', true);
  if (home.status !== 200) found.push({ id: 'quick:home', sev: 'crit', text: `главная ${home.status >= 300 && home.status < 400 ? 'перенаправляет на ' + esc(home.location) : 'отдаёт ответ ' + (home.status || 'нет')}` });
  else {
    const p = parsePage(home.text, home.headers);
    if (p.noindex) found.push({ id: 'quick:home-noindex', sev: 'crit', text: 'главная закрыта от поиска (noindex)' });
    if (p.canon && p.canon.replace(/\/$/, '') !== base) found.push({ id: 'quick:home-canon', sev: 'crit', text: `canonical главной указывает на другой адрес: ${esc(p.canon)}` });
  }
  const www = await fetchText(`https://www.${host}/`, true);
  if (www.status === 200) found.push({ id: 'quick:www', sev: 'warn', text: `www.${host} открывает копию сайта вместо перенаправления на ${host} — дубль для поисковиков` });
  else if (www.status >= 300 && www.status < 400 && !www.location.startsWith(base)) found.push({ id: 'quick:www', sev: 'warn', text: `www.${host} перенаправляет не на основной адрес: ${esc(www.location)}` });
  await syncIssues(env, 'quick:', found, send, 2);   // два раза подряд (30 минут) — чтобы не будить из-за случайного сбоя сети
  return found;
}

/* ── 2. обход карты сайта: по 6 страниц за раз, полный круг ~ за 11 часов ── */
async function sitemapUrls(base) {
  const idx = await fetchText(base + '/sitemap-index.xml');
  if (idx.status !== 200) return null;
  const locs = (x) => [...x.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, '&'));
  let urls = [];
  if (/<sitemapindex/i.test(idx.text)) for (const sm of locs(idx.text).slice(0, 5)) { const r = await fetchText(sm); if (r.status === 200) urls.push(...locs(r.text)); }
  else urls = locs(idx.text);
  return [...new Set(urls)];
}
async function seoCrawl(env, send, batch = 6) {
  const base = seoBase(env);
  let c = (await get(env, 'seo:crawl')) || { urls: [], i: 0, res: {} };
  if (!c.urls.length || c.i >= c.urls.length) {
    const urls = await sitemapUrls(base);
    if (!urls) { await syncIssues(env, 'map:', [{ id: 'map:missing', sev: 'crit', text: 'карта сайта sitemap-index.xml не открывается' }], send, 2); return; }
    const found = [];
    if (c.prevCount && urls.length < c.prevCount * 0.9) found.push({ id: 'map:shrink', sev: 'crit', text: `в карте сайта стало ${urls.length} страниц (было ${c.prevCount}) — часть страниц пропала из поиска?` });
    await syncIssues(env, 'map:', found, send);
    c = { urls: urls.map(pathOf), i: 0, res: c.res || {}, prevCount: found.length ? c.prevCount : urls.length, startedAt: Date.now(), doneAt: c.doneAt };
  }
  for (const p of c.urls.slice(c.i, c.i + batch)) {
    let r = await fetchText(base + p, true);
    if (r.status !== 200 && !(r.status >= 300 && r.status < 400)) { await new Promise((ok) => setTimeout(ok, 2500)); r = await fetchText(base + p, true); }
    const x = r.status === 200 ? parsePage(r.text, r.headers) : {};
    c.res[p] = [r.status, x.title || '', x.desc ? x.desc.length : 0, x.canon ? (x.canon === base + p ? 1 : x.canon) : 0, x.noindex ? 1 : 0, x.h1 || 0, r.location || ''];
  }
  c.i += batch;
  if (c.i >= c.urls.length) {
    const keep = new Set(c.urls); for (const k of Object.keys(c.res)) if (!keep.has(k)) delete c.res[k];
    c.doneAt = Date.now();
    await put(env, 'seo:crawl', c);
    await syncIssues(env, 'crawl:', crawlIssues(c, base), send);
  } else await put(env, 'seo:crawl', c);
}
function crawlIssues(c, base) {
  const found = [], warn = {}, titles = {};
  const add = (k, p) => (warn[k] = warn[k] || []).push(p);
  for (const [p, [st, title, dlen, canon, noindex, h1, loc]] of Object.entries(c.res)) {
    if (st !== 200) found.push({ id: 'crawl:status:' + p, sev: 'crit', text: `${esc(p)} из карты сайта ${st >= 300 && st < 400 ? 'перенаправляет на ' + esc(pathOf(loc)) : 'отдаёт ' + (st || 'нет ответа')}` });
    else {
      if (noindex) found.push({ id: 'crawl:noindex:' + p, sev: 'crit', text: `${esc(p)} закрыта от поиска (noindex), хотя есть в карте сайта` });
      if (canon === 0) add('nocanon', p);
      else if (canon !== 1) found.push({ id: 'crawl:canon:' + p, sev: String(canon).startsWith(base) ? 'warn' : 'crit', text: `${esc(p)}: canonical указывает на ${esc(canon)}` });
      if (!title) add('notitle', p); else { (titles[title] = titles[title] || []).push(p); if (title.length > 75) add('longtitle', p); }
      if (!dlen) add('nodesc', p); else if (dlen < 70 || dlen > 180) add('desclen', p);
      if (h1 !== 1) add(h1 ? 'manyh1' : 'noh1', p);
    }
  }
  const dup = Object.values(titles).filter((a) => a.length > 1).flat();
  if (dup.length) warn.duptitle = dup;
  const NAMES = { nocanon: 'нет canonical', notitle: 'нет title', longtitle: 'title длиннее 75 знаков — обрежется в выдаче', nodesc: 'нет description', desclen: 'description короче 70 или длиннее 180 знаков', noh1: 'нет заголовка h1', manyh1: 'несколько h1', duptitle: 'одинаковый title у разных страниц' };
  for (const [k, ps] of Object.entries(warn)) found.push({ id: 'crawl:' + k, sev: 'warn', text: `${NAMES[k]}: ${ps.length} ${plural(ps.length, 'страница', 'страницы', 'страниц')} (${ps.slice(0, 3).map(esc).join(', ')}${ps.length > 3 ? '…' : ''})` });
  return found;
}

/* ── 3. Google Search Console ── */
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
async function gscToken(env, scope = 'https://www.googleapis.com/auth/webmasters.readonly') {
  let k; try { k = JSON.parse(env.GSC_KEY); } catch (_) { throw new Error('секрет GSC_KEY — не JSON-ключ сервисного аккаунта'); }
  const enc = (o) => b64u(new TextEncoder().encode(JSON.stringify(o))), now = Math.floor(Date.now() / 1000);
  const unsigned = enc({ alg: 'RS256', typ: 'JWT' }) + '.' + enc({ iss: k.client_email, scope, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
  const der = Uint8Array.from(atob(String(k.private_key).replace(/-----[^-]+-----|\s/g, '')), (ch) => ch.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + b64u(sig) }) });
  const d = await r.json().catch(() => ({}));
  if (!d.access_token) throw new Error('Google не выдал доступ: ' + (d.error_description || d.error || r.status));
  return { tok: d.access_token, email: k.client_email };
}
// Подтверждение бота владельцем ресурса через файл (когда Search Console не даёт добавить сервисный аккаунт как пользователя).
// /health?seo=verify: если файла на сайте ещё нет — вернёт его имя; когда файл выложен — подтвердит и добавит ресурс в список бота.
export async function gscVerify(env) {
  const { tok, email } = await gscToken(env, 'https://www.googleapis.com/auth/siteverification https://www.googleapis.com/auth/webmasters');
  const site = { type: 'SITE', identifier: gscSite(env) }, H = { authorization: 'Bearer ' + tok, 'content-type': 'application/json' };
  const v = await fetch('https://www.googleapis.com/siteVerification/v1/webResource?verificationMethod=FILE', { method: 'POST', headers: H, body: JSON.stringify({ site }) });
  const vd = await v.json().catch(() => ({}));
  if (v.ok) {
    const a = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(gscSite(env))}`, { method: 'PUT', headers: H });
    return { verified: true, bot: email, owners: vd.owners, gscAdded: a.ok || a.status };
  }
  const t = await fetch('https://www.googleapis.com/siteVerification/v1/token', { method: 'POST', headers: H, body: JSON.stringify({ site, verificationMethod: 'FILE' }) });
  const td = await t.json().catch(() => ({}));
  return { verified: false, bot: email, file: td.token, why: vd.error?.message || v.status, tokenErr: t.ok ? undefined : td.error?.message || t.status };
}
async function gscQuery(env, tok, body) {
  const r = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(gscSite(env))}/searchAnalytics/query`, { method: 'POST', headers: { authorization: 'Bearer ' + tok, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(r.status === 403 ? `у сервисного аккаунта нет доступа к ресурсу ${gscSite(env)} в Search Console` : 'Search Console: ' + (d.error?.message || r.status));
  return d.rows || [];
}
const sum = (rows) => { const c = rows.reduce((a, r) => a + r.clicks, 0), i = rows.reduce((a, r) => a + r.impressions, 0); return { c, i, p: i ? rows.reduce((a, r) => a + r.position * r.impressions, 0) / i : 0 }; };
// ожидаемый CTR по позиции (средние значения выдачи) — для поиска страниц со слабым сниппетом
const CTR = [0, 0.27, 0.15, 0.1, 0.07, 0.05, 0.04, 0.03, 0.025, 0.02, 0.018];

async function seoGoogle(env, send, tips) {
  const { tok } = await gscToken(env), now = Date.now();
  const days = (await gscQuery(env, tok, { startDate: day(now - 40 * 864e5), endDate: day(now - 864e5), dimensions: ['date'], rowLimit: 100 })).map((r) => ({ d: r.keys[0], c: r.clicks, i: r.impressions, p: r.position }));
  const wk = days.slice(-7), pw = days.slice(-14, -7);
  const W = sum(wk.map((x) => ({ clicks: x.c, impressions: x.i, position: x.p }))), P = sum(pw.map((x) => ({ clicks: x.c, impressions: x.i, position: x.p })));
  const g = { at: now, last: wk.length ? wk[wk.length - 1].d : null, from: wk[0]?.d, wk: W, pw: P, days: days.slice(-28) };
  await put(env, 'seo:gsc', g);
  const found = [];
  if (pw.length === 7 && P.c >= 70 && W.c < P.c * 0.7) found.push({ id: 'gsc:drop', sev: 'crit', text: `Google: клики за неделю упали на ${Math.abs(pct(W.c, P.c))}% (${fmt(W.c)} против ${fmt(P.c)}) — смотрите /tips, какие запросы просели` });
  if (pw.length === 7 && P.p && W.p > P.p + 1.5) found.push({ id: 'gsc:pos', sev: 'warn', text: `Google: средняя позиция ухудшилась с ${P.p.toFixed(1)} до ${W.p.toFixed(1)}` });
  await syncIssues(env, 'gsc:', found, send);
  if (!tips) return g;

  // раз в неделю: что улучшить
  const end = g.last || day(now - 3 * 864e5), endMs = Date.parse(end);
  const [qw, qp, qp28] = [
    await gscQuery(env, tok, { startDate: day(endMs - 6 * 864e5), endDate: end, dimensions: ['query'], rowLimit: 500 }),
    await gscQuery(env, tok, { startDate: day(endMs - 13 * 864e5), endDate: day(endMs - 7 * 864e5), dimensions: ['query'], rowLimit: 500 }),
    await gscQuery(env, tok, { startDate: day(endMs - 27 * 864e5), endDate: end, dimensions: ['query', 'page'], rowLimit: 1000 }),
  ];
  const now7 = Object.fromEntries(qw.map((r) => [r.keys[0], r]));
  const lost = qp.filter((r) => r.clicks >= 5).map((r) => ({ q: r.keys[0], was: r.clicks, now: now7[r.keys[0]]?.clicks || 0, pos: now7[r.keys[0]]?.position, wasPos: r.position }))
    .filter((x) => x.now <= x.was * 0.5).sort((a, b) => b.was - b.now - (a.was - a.now)).slice(0, 5);
  const near = qp28.filter((r) => r.position >= 3.5 && r.position <= 15 && r.impressions >= 40).sort((a, b) => b.impressions - a.impressions).slice(0, 6)
    .map((r) => ({ q: r.keys[0], page: pathOf(r.keys[1]), pos: r.position, impr: r.impressions }));
  const lowctr = qp28.filter((r) => r.position <= 5 && r.impressions >= 80).map((r) => ({ q: r.keys[0], page: pathOf(r.keys[1]), pos: r.position, ctr: r.ctr, exp: CTR[Math.max(1, Math.round(r.position))], impr: r.impressions }))
    .filter((x) => x.ctr < x.exp * 0.5).sort((a, b) => (b.exp - b.ctr) * b.impr - (a.exp - a.ctr) * a.impr).slice(0, 5);
  const t = (await get(env, 'seo:tips')) || {};
  await put(env, 'seo:tips', { ...t, at: now, g: { near, lowctr, lost, period: `${day(endMs - 6 * 864e5)} — ${end}` } });
  return g;
}

// индексация ключевых страниц в Google (URL Inspection API)
async function seoIndex(env, send) {
  const { tok } = await gscToken(env), base = seoBase(env), prev = (await get(env, 'seo:idx')) || {}, res = {}, found = [];
  for (const p of KEY_PAGES) {
    const r = await fetch('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', { method: 'POST', headers: { authorization: 'Bearer ' + tok, 'content-type': 'application/json' }, body: JSON.stringify({ inspectionUrl: base + p, siteUrl: gscSite(env), languageCode: 'ru' }) }).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    const s = d.inspectionResult?.indexStatusResult;
    if (!s) { if (r && r.status === 403) throw new Error('у сервисного аккаунта нет доступа к проверке URL в Search Console'); continue; }
    res[p] = { v: s.verdict, st: s.coverageState || '', gc: s.googleCanonical || '', crawl: s.lastCrawlTime || '', ever: s.verdict === 'PASS' || prev[p]?.ever || false };
    if (s.verdict !== 'PASS') found.push({ id: 'idx:' + p, sev: prev[p]?.ever ? 'crit' : 'warn', text: `${esc(p)} — нет в индексе Google${s.coverageState ? ` («${esc(s.coverageState)}»)` : ''}${prev[p]?.ever ? ', хотя раньше была' : ''}` });
    else if (s.googleCanonical && s.googleCanonical !== base + p) found.push({ id: 'idx:gc:' + p, sev: 'warn', text: `${esc(p)} — Google считает главной копией другую страницу: ${esc(s.googleCanonical)}` });
  }
  await put(env, 'seo:idx', res);
  await syncIssues(env, 'idx:', found, send);
}

/* ── 4. Яндекс Вебмастер ── */
const YA_PROBLEMS = {
  DISALLOWED_IN_ROBOTS: 'сайт закрыт в robots.txt', DNS_ERROR: 'ошибка DNS', MAIN_PAGE_ERROR: 'главная отдаёт ошибку', THREATS: 'угрозы безопасности на сайте',
  SSL_CERTIFICATE_ERROR: 'ошибка SSL-сертификата', SLOW_AVG_RESPONSE_TIME: 'сервер отвечает медленно', URL_ALERT_4XX: 'важные страницы отдают 4xx', URL_ALERT_5XX: 'важные страницы отдают 5xx',
  NO_SITEMAPS: 'не указана карта сайта', NO_SITEMAP_MODIFICATIONS: 'карта сайта давно не обновлялась', ERRORS_IN_SITEMAPS: 'ошибки в карте сайта', NO_ROBOTS_TXT: 'нет robots.txt', ERROR_IN_ROBOTS_TXT: 'ошибки в robots.txt',
  DOCUMENTS_MISSING_TITLE: 'на страницах нет title', DOCUMENTS_MISSING_DESCRIPTION: 'на страницах нет description', DUPLICATE_PAGES: 'дубли страниц', DUPLICATE_CONTENT_ATTRS: 'одинаковые title и description',
  INSIGNIFICANT_CGI_PARAMETER: 'дубли страниц с GET-параметрами', NOT_MOBILE_FRIENDLY: 'сайт не оптимизирован для телефонов', NO_REGIONS: 'не указан регион сайта', NOT_IN_SPRAV: 'сайт не привязан к организации в Яндекс Бизнесе',
  FAVICON_ERROR: 'ошибка фавиконки', BIG_FAVICON_ABSENT: 'нет большой фавиконки', NO_METRIKA_COUNTER_BINDING: 'Метрика не привязана к Вебмастеру', NO_METRIKA_COUNTER_CRAWL_ENABLED: 'обход по счётчику Метрики выключен',
  MAIN_MIRROR_IS_NOT_HTTPS: 'главное зеркало не на https', SOFT_404: 'страницы-заглушки вместо 404', HOST_ACCESS_ERROR: 'робот Яндекса не может зайти на сайт', TOO_MANY_PAGES_WITH_ERRORS: 'много страниц с ошибками',
};
async function yaGet(env, path) {
  const r = await fetch('https://api.webmaster.yandex.net/v4' + path, { headers: { authorization: 'OAuth ' + env.YA_TOKEN } }).catch(() => null);
  const d = r ? await r.json().catch(() => ({})) : {};
  if (!r || !r.ok) throw new Error(r && r.status === 401 ? 'токен Яндекса недействителен или истёк (живёт год) — нужен новый YA_TOKEN' : 'Яндекс Вебмастер: ' + (d.error_message || d.error_code || (r ? r.status : 'нет ответа')));
  return d;
}
async function seoYandex(env, send, tips) {
  let ids = await get(env, 'seo:ya-ids');
  const host = new URL(seoBase(env)).hostname;
  if (!ids) {
    const { user_id } = await yaGet(env, '/user');
    const { hosts = [] } = await yaGet(env, `/user/${user_id}/hosts`);
    const hn = (h) => { try { return new URL(h.unicode_host_url || h.ascii_host_url).hostname; } catch (_) { return ''; } };
    const h = hosts.filter((x) => hn(x) === host).sort((a, b) => (b.verified ? 1 : 0) - (a.verified ? 1 : 0) || (String(b.ascii_host_url).startsWith('https') ? 1 : 0) - (String(a.ascii_host_url).startsWith('https') ? 1 : 0))[0];
    if (!h) throw new Error(`в Яндекс Вебмастере этого аккаунта нет сайта ${host}`);
    ids = { u: user_id, h: h.host_id };
    if (h.verified) await put(env, 'seo:ya-ids', ids);
  }
  const base = `/user/${ids.u}/hosts/${ids.h}`, found = [];
  const info = await yaGet(env, base);
  if (!info.verified) found.push({ id: 'ya:unverified', sev: 'crit', text: 'сайт в Яндекс Вебмастере не подтверждён — данные не обновляются (метатег уже в коде, нажмите «Подтвердить»)' });
  const s = info.verified ? await yaGet(env, base + '/summary') : {};
  const diag = info.verified ? (await yaGet(env, base + '/diagnostics')).problems || {} : {};
  const present = Object.entries(diag).filter(([, p]) => p.state === 'PRESENT').map(([code, p]) => ({ code, sev: p.severity }));
  for (const p of present) {
    if (p.sev === 'RECOMMENDATION') continue;
    found.push({ id: 'ya:' + p.code, sev: p.sev === 'FATAL' || p.sev === 'CRITICAL' ? 'crit' : 'warn', text: `Яндекс: ${YA_PROBLEMS[p.code] || p.code}` });
  }
  const y = { at: Date.now(), sqi: s.sqi ?? null, inSearch: s.searchable_pages_count ?? null, excluded: s.excluded_pages_count ?? null, recs: present.filter((p) => p.sev === 'RECOMMENDATION').map((p) => YA_PROBLEMS[p.code] || p.code) };
  const prev = (await get(env, 'seo:ya')) || {};
  if (prev.inSearch && y.inSearch != null && y.inSearch < prev.inSearch * 0.8 && prev.inSearch - y.inSearch >= 10) found.push({ id: 'ya:drop', sev: 'crit', text: `Яндекс: страниц в поиске стало ${y.inSearch} (было ${prev.inSearch})` });
  // точка сравнения «за неделю»: обновляется раз в 7 дней
  y.base = prev.base && Date.now() - prev.base.at < 7 * 864e5 ? prev.base : { at: Date.now(), n: y.inSearch };
  await put(env, 'seo:ya', y);
  await syncIssues(env, 'ya:', found, send);
  if (tips && info.verified) {
    const to = day(Date.now() - 2 * 864e5), from = day(Date.now() - 8 * 864e5);
    const q = await yaGet(env, `${base}/search-queries/popular?order_by=TOTAL_SHOWS&query_indicator=TOTAL_SHOWS&query_indicator=TOTAL_CLICKS&query_indicator=AVG_SHOW_POSITION&date_from=${from}&date_to=${to}&limit=500`).catch(() => null);
    const near = (q?.queries || []).map((x) => ({ q: x.query_text, impr: x.indicators?.TOTAL_SHOWS || 0, pos: x.indicators?.AVG_SHOW_POSITION || 0 }))
      .filter((x) => x.pos >= 3.5 && x.pos <= 15 && x.impr >= 20).sort((a, b) => b.impr - a.impr).slice(0, 5);
    const t = (await get(env, 'seo:tips')) || {};
    await put(env, 'seo:tips', { ...t, at: Date.now(), y: { near, recs: y.recs } });
  }
}

/* ── запуск по расписанию (cron каждые 15 минут) ── */
async function runSource(env, name, fn, send) {
  const src = (await get(env, 'seo:src')) || {};
  try { await fn(); src[name] = { ok: true, at: Date.now() }; await syncIssues(env, 'src:' + name, [], send); }
  catch (e) {
    src[name] = { ok: false, at: Date.now(), err: String(e.message || e).slice(0, 300) };
    await syncIssues(env, 'src:' + name, [{ id: 'src:' + name, sev: 'crit', text: `не получилось забрать данные (${name === 'ya' ? 'Яндекс Вебмастер' : 'Google Search Console'}): ${esc(src[name].err)}` }], send);
  }
  await put(env, 'seo:src', src);
}
const isMonday = (ms) => new Date(ms + 5 * 3600e3).getUTCDay() === 1;   // по Алматы
export async function seoTick(env, scheduledTime, send) {
  const t = new Date(scheduledTime), hm = t.getUTCHours() * 60 + t.getUTCMinutes();
  await seoQuick(env, send).catch((e) => console.log('seo quick', e?.message));
  const tipsDue = async () => isMonday(scheduledTime) || !((await get(env, 'seo:tips')) || {}).at;
  // раз в сутки, до сводки в 9:00 по Алматы (04:00 UTC)
  if (hm === 3 * 60 && env.YA_TOKEN) return runSource(env, 'ya', async () => seoYandex(env, send, await tipsDue()), send);
  if (hm === 3 * 60 + 15 && env.GSC_KEY) return runSource(env, 'gsc', async () => seoGoogle(env, send, await tipsDue()), send);
  if (hm === 3 * 60 + 30 && env.GSC_KEY) return runSource(env, 'gsc', () => seoIndex(env, send), send);
  await seoCrawl(env, send).catch((e) => console.log('seo crawl', e?.message));
}
// ручной запуск всех источников (не чаще раза в 10 минут) — для проверки после подключения доступов
export async function seoRunNow(env, send) {
  const last = (await get(env, 'seo:manual')) || 0;
  if (Date.now() - last < 10 * 60e3) return { ok: false, error: 'уже запускали меньше 10 минут назад' };
  await put(env, 'seo:manual', Date.now());
  await seoQuick(env, send).catch(() => null);
  if (env.YA_TOKEN) await runSource(env, 'ya', () => seoYandex(env, send, true), send);
  if (env.GSC_KEY) { await runSource(env, 'gsc', () => seoGoogle(env, send, true), send); await runSource(env, 'gsc', () => seoIndex(env, send), send); }
  return { ok: true, ...(await seoHealth(env)) };
}
// для /health?seo=1 — только состояние, без данных о запросах
export async function seoHealth(env) {
  const [src, issues, crawl] = await Promise.all([get(env, 'seo:src'), get(env, 'seo:issues'), get(env, 'seo:crawl')]);
  const v = Object.values(issues || {});
  return { gsc: env.GSC_KEY ? src?.gsc || 'ещё не запускался' : 'не подключён', ya: env.YA_TOKEN ? src?.ya || 'ещё не запускался' : 'не подключён',
    crawl: crawl ? { pages: crawl.urls.length, checked: Math.min(crawl.i, crawl.urls.length), doneAt: crawl.doneAt || null } : null, crit: v.filter((x) => x.s === 'crit').length, warn: v.filter((x) => x.s === 'warn').length };
}

/* ── тексты для Telegram ── */
export async function seoSummaryLines(env) {
  const [g, y, issues, crawl] = await Promise.all([get(env, 'seo:gsc'), get(env, 'seo:ya'), get(env, 'seo:issues'), get(env, 'seo:crawl')]);
  const v = Object.values(issues || {}), crit = v.filter((x) => x.s === 'crit').length, warn = v.filter((x) => x.s === 'warn').length;
  const out = [];
  if (env.GSC_KEY && g?.wk) out.push(`🔎 Google за неделю: ${fmt(g.wk.c)} ${plural(Math.round(g.wk.c), 'клик', 'клика', 'кликов')}${g.pw?.c ? ` (${sign(pct(g.wk.c, g.pw.c))})` : ''}, показов ${fmt(g.wk.i)}, ср. позиция ${g.wk.p.toFixed(1)}`);
  else if (!env.GSC_KEY) out.push('🔎 Google Search Console не подключён — статистики поиска нет');
  if (env.YA_TOKEN && y?.at) out.push(`🔎 Яндекс: ${y.sqi != null ? `ИКС ${y.sqi}, ` : ''}в поиске ${y.inSearch ?? '—'} стр.${y.base?.n != null && y.inSearch != null && y.inSearch !== y.base.n ? ` (${y.inSearch > y.base.n ? '+' : '−'}${Math.abs(y.inSearch - y.base.n)} за неделю)` : ''}`);
  else if (!env.YA_TOKEN) out.push('🔎 Яндекс Вебмастер не подключён');
  out.push(crit ? `🚨 SEO: критичных проблем ${crit}${warn ? `, замечаний ${warn}` : ''} — /seo` : `✅ SEO-техника: ${crawl?.urls?.length || '—'} страниц сайта в порядке${warn ? `, замечаний ${warn} — /seo` : ''}`);
  return out;
}
export async function seoText(env) {
  const [g, y, issues, crawl, idx, src] = await Promise.all(['seo:gsc', 'seo:ya', 'seo:issues', 'seo:crawl', 'seo:idx', 'seo:src'].map((k) => get(env, k)));
  const v = Object.values(issues || {}), crit = v.filter((x) => x.s === 'crit'), warn = v.filter((x) => x.s === 'warn');
  const lines = ['<b>SEO сейчас</b>'];
  if (env.GSC_KEY) {
    if (src?.gsc && !src.gsc.ok) lines.push(`Google: ⚠️ ${esc(src.gsc.err)}`);
    else if (g?.wk) {
      lines.push(`<b>Google</b>, ${g.from} — ${g.last}: ${fmt(g.wk.c)} кликов${g.pw?.c ? ` (${sign(pct(g.wk.c, g.pw.c))} к прошлой неделе)` : ''}, показов ${fmt(g.wk.i)}${g.pw?.i ? ` (${sign(pct(g.wk.i, g.pw.i))})` : ''}, ср. позиция ${g.wk.p.toFixed(1)}${g.pw?.p ? ` (была ${g.pw.p.toFixed(1)})` : ''}`);
      const spark = (g.days || []).slice(-14).map((x) => x.c); const mx = Math.max(1, ...spark);
      if (spark.length) lines.push(`Клики по дням: ${spark.map((c) => '▁▂▃▄▅▆▇█'[Math.min(7, Math.floor((c / mx) * 7.99))]).join('')}`);
    } else lines.push('Google: данные появятся после ночной проверки');
    if (idx) { const ok = Object.values(idx).filter((x) => x.v === 'PASS').length, n = Object.keys(idx).length; lines.push(`Ключевые страницы в индексе Google: ${ok} из ${n}`); }
  } else lines.push('Google Search Console: не подключён');
  if (env.YA_TOKEN) {
    if (src?.ya && !src.ya.ok) lines.push(`Яндекс: ⚠️ ${esc(src.ya.err)}`);
    else if (y?.at) lines.push(`<b>Яндекс</b>: ${y.sqi != null ? `ИКС ${y.sqi}, ` : ''}в поиске ${y.inSearch ?? '—'} стр., исключено ${y.excluded ?? '—'}`);
    else lines.push('Яндекс: данные появятся после ночной проверки');
  } else lines.push('Яндекс Вебмастер: не подключён');
  lines.push(crawl ? `Техника: в карте сайта ${crawl.urls.length} страниц${crawl.doneAt ? `, последний полный обход ${new Intl.DateTimeFormat('ru-RU', { timeZone: 'Asia/Almaty', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(crawl.doneAt)).replace(',', '')}` : `, идёт первый обход (${Math.min(crawl.i, crawl.urls.length)} из ${crawl.urls.length})`}` : 'Техника: первый обход сайта ещё не начался');
  if (crit.length) lines.push('', `🚨 <b>Критично (${crit.length})</b>`, ...crit.slice(0, 12).map((x) => '• ' + x.t), ...(crit.length > 12 ? [`…и ещё ${crit.length - 12}`] : []));
  if (warn.length) lines.push('', `⚠️ <b>Замечания (${warn.length})</b>`, ...warn.slice(0, 12).map((x) => '• ' + x.t));
  if (!crit.length && !warn.length) lines.push('', '✅ Проблем не найдено');
  lines.push('', 'Что улучшить: /tips');
  return lines.join('\n');
}
export async function tipsText(env) {
  const [t, issues] = await Promise.all([get(env, 'seo:tips'), get(env, 'seo:issues')]);
  const L = ['💡 <b>Что улучшить в SEO</b>'];
  const g = t?.g, y = t?.y;
  if (g?.near?.length) L.push('', '<b>Google: почти в топе</b> — дописать на страницу ответ на запрос (абзац, вопрос-ответ), поставить на неё ссылки с других страниц:', ...g.near.map((x) => `• «${esc(x.q)}» — позиция ${x.pos.toFixed(1)}, ${fmt(x.impr)} показов → ${esc(x.page)}`));
  if (g?.lowctr?.length) L.push('', '<b>Google: высоко, но мало кликают</b> — переписать title и description, чтобы сниппет отвечал на запрос:', ...g.lowctr.map((x) => `• «${esc(x.q)}» — позиция ${x.pos.toFixed(1)}, CTR ${(x.ctr * 100).toFixed(1)}% (обычно ~${Math.round(x.exp * 100)}%) → ${esc(x.page)}`));
  if (g?.lost?.length) L.push('', '<b>Google: просели за неделю</b> — проверить, открывается ли страница и не сменился ли адрес:', ...g.lost.map((x) => `• «${esc(x.q)}» — было ${x.was} ${plural(x.was, 'клик', 'клика', 'кликов')}, стало ${x.now}${x.pos ? `, позиция ${x.wasPos.toFixed(1)} → ${x.pos.toFixed(1)}` : ''}`));
  if (y?.near?.length) L.push('', '<b>Яндекс: почти в топе</b>:', ...y.near.map((x) => `• «${esc(x.q)}» — позиция ${x.pos.toFixed(1)}, ${fmt(x.impr)} показов`));
  if (y?.recs?.length) L.push('', '<b>Яндекс советует</b>: ' + y.recs.map(esc).join('; '));
  const warn = Object.values(issues || {}).filter((x) => x.s === 'warn');
  if (warn.length) L.push('', '<b>Техника</b>:', ...warn.slice(0, 10).map((x) => '• ' + x.t));
  if (L.length === 1) L.push('', env.GSC_KEY || env.YA_TOKEN ? 'Пока советов нет: данные соберутся после ночной проверки, советы обновляются по понедельникам.' : 'Советы по запросам появятся, когда подключим Google Search Console и Яндекс Вебмастер. Сейчас бот следит только за техникой сайта — замечаний нет.');
  else if (g?.period) L.push('', `Данные Google за ${g.period.replace(/(\d{4})-(\d\d)-(\d\d)/g, '$3.$2')} и 4 недели до этого. Обновляется по понедельникам.`);
  return L.join('\n');
}
