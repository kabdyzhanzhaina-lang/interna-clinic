// Отдельный ключ на событие: одновременные записи не перетирают общий счётчик.
const DAY = 86400000;
const PREFIX = 'err-event:';
// Скрипт робота, запущенный поверх страницы: случайное имя функции (буквы и цифры) и место
// в самом начале HTML, где у нас только <meta> (первый <script> — дальше 2000-го символа).
const injected = e => /\bself\.(?=[a-z_]*\d)[a-z0-9_]{8,} is not a function$/i.test(e.msg) &&
  e.line === 1 && e.col > 0 && e.col <= 200 && /^https?:\/\/[^/]+\/(?:.*\/)?$/.test(e.src);
// Служебный скрипт встроенного браузера Instagram/Facebook на iPhone: нет связи с приложением.
const inApp = e => /undefined is not an object \(evaluating 'window\.webkit\.messageHandlers/.test(e.msg) &&
  /Instagram|FBAN|FBAV/.test(e.ua) && /^https?:\/\/[^/]+\/(?:.*\/)?$/.test(e.src);
const ignored = e => e.kind === 'js' && (injected(e) || inApp(e) ||
  /^iabjs:\/\/navigation_performance_logger_android\/?$/i.test(e.src) &&
  /Error invoking postMessage: Java object is gone/.test(e.msg));
const identity = e => JSON.stringify([e.kind, e.msg, e.src, e.line]);
const clean = (v, n) => String(v ?? '').replace(/[\r\n]/g, ' ').slice(0, n);
const pos = v => Number.isSafeInteger(v) && v > 0 ? v : 0;

export async function saveError(kv, body, now = Date.now()) {
  const kind = body.kind === 'form' ? 'form' : 'js';
  const msg = clean(body.msg, 300).trim();
  const src = clean(body.src, 200).split(/[?#]/)[0];
  const e = { kind, msg, src, line: pos(body.line), col: pos(body.col), last: now,
    page: clean(body.page, 200).split(/[?#]/)[0], ua: clean(body.ua, 160) };
  if (!msg || ignored(e) || /^(Script error\.?|ResizeObserver loop.*|Load failed|cancelled|отменено)$/i.test(msg) ||
      /^(chrome|moz|safari)-extension:|^webkit-masked-url:/.test(src)) return null;
  if (kind === 'js' && msg.includes('indexOf') && Array.isArray(body.frames)) {
    e.frames = body.frames.slice(0, 4).filter(f => typeof f === 'string' &&
      /^https?:\/\/[\w.-]+(?::\d+)?\/[\w./%-]*:\d+:\d+$/.test(f) && f.length <= 180);
    e.phase = ['loading','interactive','complete'].includes(body.phase) ? body.phase : '';
  }
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity(e)));
  const key = 'err-alert:' + Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
  const prior = await kv.get(key, 'json');
  e.first = prior ? prior.first : now;
  await kv.put(PREFIX + now + ':' + crypto.randomUUID(), JSON.stringify(e), { expirationTtl: 86500 });
  // Повтор формы — через 30 минут, первая диагностика indexOf — сразу.
  const diagnostic = Boolean(e.frames && (e.frames.length || e.phase));
  if (prior && !(kind === 'form' && now - prior.at >= 1800000) && !(diagnostic && !prior.diagnostic)) return null;
  await kv.put(key, JSON.stringify({ first: e.first, at: now, diagnostic }), { expirationTtl: 604800 });
  return e;
}

export async function recentErrors(kv, now = Date.now()) {
  const from = now - DAY;
  const groups = new Map();
  function add(e, count, pages) {
    if (!e || e.last <= from || e.last > now || ignored(e)) return;
    const key = identity(e);
    const prev = groups.get(key);
    const latest = !prev || e.last >= prev.last;
    const oldPages = prev ? prev.pages : [];
    groups.set(key, {
      ...(latest ? e : prev),
      count: count + (prev ? prev.count : 0),
      first: prev ? Math.min(prev.first, e.first) : e.first,
      pages: [...new Set(latest ? pages.concat(oldPages) : oldPages.concat(pages))].filter(Boolean).slice(0, 5)
    });
  }
  // Старый формат знает только первый и последний момент. После 50 была выборка.
  for (const e of Object.values(await kv.get('errs', 'json') || {})) {
    const full = e.first > from;
    add(e, full ? Math.min(50, e.count) : 1, full ? e.pages : []);
  }
  let cursor;
  do {
    const batch = await kv.list({ prefix: PREFIX, cursor, limit: 100 });
    const keys = batch.keys.map(k => k.name);
    if (keys.length) {
      const events = await kv.get(keys, 'json');
      for (const e of events.values()) if (e) add(e, 1, [e.page]);
    }
    cursor = batch.list_complete ? undefined : batch.cursor;
  } while (cursor);
  return [...groups.values()].sort((a, b) => b.count - a.count);
}
