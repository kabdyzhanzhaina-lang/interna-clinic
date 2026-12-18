/**
 * Interna Clinic — API сайта и админка «Интеграции».
 *
 *  POST /lead            заявка с сайта → CRM по настройкам (Битрикс24 / своя CRM / обе) + журнал
 *  GET  /slots           свободные окна для виджета записи (проксирует CRM, если настроено)
 *  GET  /health          проверка
 *  GET  /admin           админка интеграций (Basic-auth, пароль — секрет ADMIN_PASSWORD)
 *  POST /admin/save      сохранить настройки
 *  POST /admin/test      отправить тестовый лид
 *  GET  /admin/log       последние 50 заявок
 *  POST /admin/tg        проверить бота-сторожа в Telegram
 *  POST /err             ошибка у посетителя на странице (сайт присылает сам, без личных данных)
 *  POST /tg              вебхук Telegram-бота (команды /start, /status, /errors)
 *
 * Настройки хранятся в KV под ключом "integrations":
 *  { provider: "bitrix" | "custom" | "both" | "none",
 *    bitrix: { webhook, assignedById, sourceId, statusId, tagField },
 *    custom: { url, token, method },
 *    notify: { email, mode: "fail" | "always", whatsapp },
 *    wa: { phoneId, to, template, lang } }   — уведомления в WhatsApp через Cloud API (токен — секрет WA_TOKEN)
 *
 * Каждая заявка получает тип (приём / check-up / KIDS / вакансия / акция): он попадает в заголовок лида,
 * в теги «Сайт» + тип (поле tagField в Битрикс24) и в комментарий. Стадия лида — statusId (по умолчанию NEW — «Новый лид»).
 * Если CRM не ответила (или заявки никуда не отправляются), копия уходит на e-mail из notify.email —
 * через Resend (секрет RESEND_API_KEY) либо, без ключа, через formsubmit.co.
 * WhatsApp: если заданы wa.phoneId, wa.to и секрет WA_TOKEN, каждая заявка сразу уходит сообщением администратору
 * (шаблон wa.template с 4 параметрами: тип, имя, телефон, детали; без шаблона — обычный текст, который WhatsApp
 * доставляет только в течение 24 часов после того, как получатель сам написал на номер клиники).
 */

/* ───────── тип заявки ───────── */
const TYPES = { visit: 'Приём', checkup: 'Check-up', kids: 'KIDS', vacancy: 'Вакансия', promo: 'Акция', gastro: 'Гастрочекап' };
function leadType(lead) {
  const t = String(lead.type || '').toLowerCase();
  if (TYPES[t]) return t;
  const s = `${lead.service || ''} ${lead.page || ''}`.toLowerCase();
  if (/ваканс|резюме|vacanc/.test(s)) return 'vacancy';
  if (/гастрочек|\/gastro-checkup/.test(s)) return 'gastro';
  if (/check-?up|чек-?ап|\/checkup/.test(s)) return 'checkup';
  if (/kids|детск|\/kids/.test(s)) return 'kids';
  if (/акци|\/promo/.test(s)) return 'promo';
  return 'visit';
}
const leadTags = (lead) => ['Сайт', TYPES[leadType(lead)]];
const leadComment = (lead) => [
  `Тип: ${TYPES[leadType(lead)]}`, `Теги: ${leadTags(lead).join(', ')}`, `Услуга: ${lead.service || '-'}`, ...gastroLines(lead),
  lead.date ? `Дата: ${lead.date}` : '', lead.time ? `Время: ${lead.time}` : '', lead.slot && !lead.date ? `Желаемое время: ${lead.slot}` : '',
  lead.contact ? `Связь: ${lead.contact}` : '', lead.format ? `Формат: ${lead.format}` : '',
  lead.position ? `Должность: ${lead.position}` : '', lead.message ? `Сообщение: ${lead.message}` : '', lead.resumeName ? `Резюме: ${lead.resumeName} (во вложении письма)` : '',
  `Страница: ${lead.page || '-'}`, lead.referrer ? `Источник перехода: ${lead.referrer}` : '',
  lead.utm_source ? `UTM: ${lead.utm_source} / ${lead.utm_medium || '-'} / ${lead.utm_campaign || '-'}${lead.utm_content ? ` / ${lead.utm_content}` : ''}${lead.utm_term ? ` / ${lead.utm_term}` : ''}` : '',
  ...sourceLines(lead).filter((l) => !l.startsWith('Кампания')), clickIds(lead),
].filter(Boolean).join('\n');

// +77015141992 → +7 (701) 514-19-92 — как в заявках со старого сайта
const fmtPhone = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.length === 11 && /^[78]/.test(d) ? `+7 (${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7, 9)}-${d.slice(9)}` : p; };
// что за заявка — в заголовок сделки и в поле «Форма» (UF_CRM_FORMNAME, то же поле, куда Tilda писала «Записаться»)
// идентификаторы рекламных кликов (Google, Яндекс, Meta, TikTok) — по ним реклама сопоставляет заявку с кликом
const CLICK_IDS = ['gclid', 'gbraid', 'wbraid', 'yclid', 'ymclid', 'fbclid', 'ttclid'];
const clickIds = (lead) => CLICK_IDS.filter((k) => lead[k]).map((k) => `${k}: ${lead[k]}`).join('\n');
// лендинг гастрочекапа: откуда пришёл человек, даже без UTM (по gclid/yclid/fbclid или сайту-источнику), и адрес входа со всеми метками
const SOURCE_BY = { utm: 'по UTM-меткам', referrer: 'по сайту, с которого перешёл', direct: 'прямой заход', internal: 'с сайта клиники' };
const sourceLines = (lead) => !lead.source || !lead.source_by ? [] : [
  `Источник: ${lead.source}${lead.medium ? ` / ${lead.medium}` : ''} (${SOURCE_BY[lead.source_by] || `по ${lead.source_by}`})`,
  lead.utm_campaign ? `Кампания: ${lead.utm_campaign}` : '', lead.utm_id ? `ID кампании: ${lead.utm_id}` : '',
  lead.attr_date ? `Рекламный переход: ${lead.attr_date.split('-').reverse().join('.')}, заявка — при повторном заходе (${!lead.visit_source || /^\(direct\)/.test(lead.visit_source) ? 'напрямую' : lead.visit_source})` : '',
  lead.landing ? `Адрес входа: ${lead.landing}` : '',
].filter(Boolean);
const FORM_NAMES = { visit: 'Запись на приём', checkup: 'Check-up', kids: 'Interna KIDS', vacancy: 'Вакансия', promo: 'Акция', gastro: 'Гастрочекап' };
// лендинг /gastro-checkup/: блок, где оставили заявку, блок рекламы, с которого пришли, и технический ID (по нему сверяются CRM и Google Ads)
const gastroLines = (lead) => [
  lead.direction ? `Направление: ${lead.direction}` : '',
  lead.direction_first && lead.direction_first !== lead.direction ? `Пришёл из рекламы блока: ${lead.direction_first}` : '',
  lead.lead_id ? `ID заявки: ${lead.lead_id}` : '',
  lead.lang === 'kk' ? 'Язык страницы: казахский' : '',
].filter(Boolean);
const formName = (lead) => {
  const kind = FORM_NAMES[leadType(lead)], svc = String(lead.service || '').trim();
  if (!svc) return kind;
  return svc.toLowerCase().startsWith(kind.toLowerCase()) ? svc : `${kind} · ${svc}`;
};
const pageUrl = (p) => { const page = String(p || '/'); return 'https://internaclinic.kz' + (page === '/' ? '/' : page.replace(/\/+$/, '')); };
// карточка заявки для ленты сделки: построчно, только заполненное
const leadCard = (lead) => [
  `Заявка с сайта: ${formName(lead)}`,
  lead.name ? `Имя: ${lead.name}` : '', `Телефон: ${fmtPhone(lead.phone)}`, ...gastroLines(lead),
  lead.date ? `Дата: ${lead.date}` : '', lead.time ? `Время: ${lead.time}` : '', lead.slot && !lead.date ? `Желаемое время: ${lead.slot}` : '',
  lead.format ? `Формат: ${lead.format}` : '', lead.contact ? `Как связаться: ${lead.contact}` : '',
  lead.position ? `Должность: ${lead.position}` : '', lead.message ? `\n${lead.message}\n` : '', lead.resumeName ? `Резюме: ${lead.resumeName} (во вложении письма)` : '',
  `Страница заявки: ${pageUrl(lead.page)}`, lead.referrer ? `Пришёл со страницы: ${lead.referrer}` : '',
  ...(lead.source_by ? sourceLines(lead) : [lead.utm_source ? `Реклама: ${lead.utm_source} / ${lead.utm_medium || '-'} / ${lead.utm_campaign || '-'}` : '']),
  lead.utm_content ? `Объявление: ${lead.utm_content}` : '', lead.utm_term ? `Ключевое слово: ${lead.utm_term}` : '', clickIds(lead),
].filter(Boolean).join('\n');

// Поля сделки «Колл центр» в Битрикс24 internaclinic (коды из crm.deal.fields). Лид их не переносит — заполняем в сделке после конвертации.
// «Дата и время записи» намеренно не трогаем: с сайта приходит желаемое время, а не запись; от этого поля зависят роботы и уведомления пациенту.
const DF = {
  direction: 'UF_CRM_1748430318121',   // Направление услуги: 1060 Стационар, 1062 Видеокапсула, 1064 Баллон, 1066 Запись к врачу, 1092 Чек-ап
  checkupType: 'UF_CRM_1789014768781', // Тип Чекап: 3111 Стационар, 3113 Амбулаторно
  checkup: 'UF_CRM_1787745817351',     // Какой чекап Вас интересует?
  doctor: 'UF_CRM_1771783582854',      // Врач (строка)
  comment: 'UF_CRM_1688101424934',     // Комментарий.
  city: 'UF_CRM_1710360213098',        // Город обращения (строка)
  heard: 'UF_CRM_1776662771370',       // Откуда узнали о нас: 2901 Google, 2903 Instagram, 2905 2GIS
};
function dealFields(lead) {
  const t = leadType(lead), svc = String(lead.service || '').trim(), low = `${svc} ${lead.page || ''}`.toLowerCase();
  const f = {};
  if (t === 'checkup' || t === 'gastro') f[DF.direction] = 1092;
  else if (/баллон|baloon/.test(low)) f[DF.direction] = 1064;
  else if (/капсул|capsule/.test(low)) f[DF.direction] = 1062;
  else if (/стационар/.test(low)) f[DF.direction] = 1060;
  else if (t !== 'vacancy') f[DF.direction] = 1066;
  if (t === 'gastro') f[DF.checkup] = svc || 'Гастрочекап';   // «Гастрочекап · Печень»
  if (t === 'checkup') {
    const prog = svc.replace(/^check-?up\s*·?\s*/i, '').trim();
    if (prog) f[DF.checkup] = prog;
    if (/амбулатор/i.test(lead.format)) f[DF.checkupType] = 3113;
    else if (/стационар/i.test(lead.format)) f[DF.checkupType] = 3111;
  }
  const doc = svc.match(/^Приём\s*·\s*(.+)$/);
  if (doc) f[DF.doctor] = doc[1].trim();
  const city = String(lead.message || '').match(/Город:\s*([^\n]+)/);
  if (city) f[DF.city] = city[1].trim();
  const src = `${lead.utm_source || ''} ${lead.source_by ? lead.source : ''} ${lead.gclid ? 'google' : ''} ${lead.referrer || ''}`.toLowerCase();
  if (/google/.test(src)) f[DF.heard] = 2901; else if (/instagram|\big\b/.test(src)) f[DF.heard] = 2903; else if (/2gis/.test(src)) f[DF.heard] = 2905;
  f[DF.comment] = [
    svc && `Услуга: ${svc}`, (lead.date || lead.time) && `Желаемое время: ${[lead.date, lead.time].filter(Boolean).join(', ')}`,
    lead.format && `Формат: ${lead.format}`, lead.contact && `Связь: ${lead.contact}`, lead.message && String(lead.message).replace(/\n/g, '; '),
  ].filter(Boolean).join(' · ').slice(0, 1000);
  return f;
}

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } });

const cors = (req, env) => {
  const origin = req.headers.get('origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim());
  const ok = allowed.includes(origin);
  return {
    'access-control-allow-origin': ok ? origin : allowed[0] || '*',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
    'access-control-allow-headers': 'content-type',
    'vary': 'origin',
  };
};

const getSettings = async (env) => (await env.SETTINGS.get('integrations', 'json')) || { provider: 'none', bitrix: {}, custom: {}, notify: {}, wa: {} };

/* ───────── отправка в CRM ───────── */
async function toBitrix(lead, cfg) {
  if (!cfg.webhook) throw new Error('Не задан вебхук Битрикс24');
  const tags = leadTags(lead);
  // Заголовок и «Дополнительно об источнике» — в том же виде, что у заявок со старого сайта (Tilda),
  // чтобы колл-центр и роботы воронки видели привычную карточку: «Заявка с сайта +7 (777) 018-58-87 от 15.12.2026 15:10:03».
  // Время — московское, как в заявках Tilda и в часовом поясе портала.
  const ts = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
    .format(new Date()).replace(',', '');
  const fields = {
    TITLE: `Заявка с сайта ${fmtPhone(lead.phone)} от ${ts} · ${formName(lead)}`,
    NAME: lead.name || '',
    PHONE: [{ VALUE: lead.phone, VALUE_TYPE: 'WORK' }],
    STATUS_ID: cfg.statusId || 'NEW',               // стадия «Новый лид» (код из CRM → Настройки → Стадии лидов)
    SOURCE_ID: cfg.sourceId || 'WEB',
    SOURCE_DESCRIPTION: pageUrl(lead.page),
    UF_CRM_FORMNAME: formName(lead),
    COMMENTS: leadCard(lead).replace(/\n/g, '<br>'),
    UTM_SOURCE: lead.utm_source || '', UTM_MEDIUM: lead.utm_medium || '', UTM_CAMPAIGN: lead.utm_campaign || '', UTM_CONTENT: lead.utm_content || '', UTM_TERM: lead.utm_term || '',
  };
  if (cfg.assignedById) fields.ASSIGNED_BY_ID = cfg.assignedById;
  if (cfg.tagField) fields[cfg.tagField] = tags.join(', ');   // пользовательское поле «Теги» (UF_CRM_…), создаётся в CRM один раз
  const url = cfg.webhook.replace(/\/+$/, '') + '/crm.lead.add.json';
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fields, params: { REGISTER_SONET_EVENT: 'Y' } }) }).catch(() => { throw new Error('Битрикс24: адрес вебхука недоступен'); });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.error) throw new Error(`Битрикс24: ${data.error_description || data.error || r.status}`);
  return { id: data.result, tags };
}

// Робот портала сразу превращает лид в сделку «Колл центр → Новый лид», а поле «Комментарий» в карточке сделки не выведено.
// Поэтому детали заявки дублируем комментарием в ленту сделки — колл-центр видит их сразу под «Создана сделка».
async function commentDeal(lead, leadId, cfg) {
  if (!cfg.webhook || !leadId) return;
  const call = async (method, body) => {
    const r = await fetch(cfg.webhook.replace(/\/+$/, '') + `/${method}.json`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return (await r.json().catch(() => ({}))).result;
  };
  let target = { ENTITY_TYPE: 'lead', ENTITY_ID: leadId };
  for (let i = 0; i < 6; i++) {
    await new Promise((res) => setTimeout(res, 1500));
    const deals = await call('crm.deal.list', { filter: { LEAD_ID: leadId }, select: ['ID'] }).catch(() => null);
    if (deals?.length) { target = { ENTITY_TYPE: 'deal', ENTITY_ID: deals[0].ID }; break; }
  }
  if (target.ENTITY_TYPE === 'deal') await call('crm.deal.update', { id: target.ENTITY_ID, fields: dealFields(lead) }).catch(() => null);
  await call('crm.timeline.comment.add', { fields: { ...target, COMMENT: leadCard(lead) } }).catch(() => null);
}

/* ───────── запасной канал: письмо ───────── */
async function toEmail(lead, settings, env, results) {
  const to = settings.notify?.email; if (!to) throw new Error('Не задан e-mail');
  const failed = Object.entries(results).filter(([, r]) => r.error).map(([k, r]) => `${k}: ${r.error}`);
  const subject = `${failed.length ? '⚠️ CRM не ответила · ' : ''}Заявка с сайта · ${TYPES[leadType(lead)]} · ${lead.service || 'Запись'} · ${lead.phone}`;
  const text = `${lead.name ? 'Имя: ' + lead.name + '\n' : ''}Телефон: ${lead.phone}\n${leadComment(lead)}${failed.length ? '\n\nОшибки доставки в CRM:\n' + failed.join('\n') : ''}`;
  if (env.RESEND_API_KEY) {
    const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${env.RESEND_API_KEY}` },
      body: JSON.stringify({ from: env.MAIL_FROM || 'Сайт Interna Clinic <site@internaclinic.kz>', to: [to], subject, text, ...(lead.resume ? { attachments: [{ filename: lead.resumeName || 'resume', content: lead.resume }] } : {}) }) });
    if (!r.ok) throw new Error(`Resend: HTTP ${r.status}`);
    return { via: 'resend' };
  }
  // без ключа — formsubmit.co (адрес нужно один раз подтвердить по письму-активации)
  const r = await fetch(`https://formsubmit.co/ajax/${encodeURIComponent(to)}`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ _subject: subject, _template: 'box', ...Object.fromEntries(text.split('\n').map((l) => l.split(/:\s(.+)/)).filter((x) => x[1]).map(([k, v]) => [k, v])) }) }).catch(() => { throw new Error('formsubmit недоступен'); });
  if (!r.ok) throw new Error(`formsubmit: HTTP ${r.status}`);
  return { via: 'formsubmit' };
}

/* ───────── уведомление в WhatsApp (Meta Cloud API) ─────────
 * Шаблон (категория Utility, язык wa.lang, по умолчанию ru) с четырьмя параметрами тела:
 *   {{1}} тип заявки · {{2}} имя · {{3}} телефон · {{4}} детали (услуга, дата, связь, страница)
 * В параметрах шаблона WhatsApp запрещает переводы строк и табуляции — детали склеиваются через « · ». */
const waParam = (v, n = 300) => String(v || '—').replace(/\s+/g, ' ').trim().slice(0, n) || '—';
const waPhone = (v) => String(v || '').replace(/\D/g, '').replace(/^8(\d{10})$/, '7$1');
async function toWhatsApp(lead, cfg, env, results) {
  if (!env.WA_TOKEN) throw new Error('Не задан секрет WA_TOKEN');
  if (!cfg.phoneId) throw new Error('Не задан Phone number ID');
  const to = String(cfg.to || '').split(/[,;]+/).map(waPhone).filter((x) => x.length >= 10);
  if (!to.length) throw new Error('Не задан номер получателя');
  const failed = Object.entries(results).filter(([, r]) => r.error).map(([k]) => k);
  const type = `${failed.length ? '⚠️ CRM не ответила · ' : ''}${TYPES[leadType(lead)]}`;
  const details = [lead.service ? `Услуга: ${lead.service}` : '', lead.date ? `Дата: ${lead.date}` : '', lead.time ? `Время: ${lead.time}` : '', lead.slot && !lead.date ? `Желаемое время: ${lead.slot}` : '',
    lead.contact ? `Связь: ${lead.contact}` : '', lead.format ? `Формат: ${lead.format}` : '', lead.position ? `Должность: ${lead.position}` : '', lead.message ? `Сообщение: ${lead.message}` : '', `Страница: ${lead.page || '-'}`].filter(Boolean).join(' · ');
  const body = cfg.template
    ? { type: 'template', template: { name: cfg.template, language: { code: cfg.lang || 'ru' }, components: [{ type: 'body', parameters: [waParam(type, 60), waParam(lead.name, 120), waParam(lead.phone, 30), waParam(details, 700)].map((text) => ({ type: 'text', text })) }] } }
    : { type: 'text', text: { body: `Новая заявка с сайта · ${type}\n${lead.name ? 'Имя: ' + lead.name + '\n' : ''}Телефон: ${lead.phone}\n${leadComment(lead)}` } };
  const api = `https://graph.facebook.com/${env.WA_API_VERSION || 'v23.0'}/${cfg.phoneId}/messages`;
  const sent = [];
  for (const num of to) {
    const r = await fetch(api, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${env.WA_TOKEN}` }, body: JSON.stringify({ messaging_product: 'whatsapp', to: num, ...body }) })
      .catch(() => { throw new Error('WhatsApp: API недоступен'); });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`WhatsApp: ${d.error?.message || 'HTTP ' + r.status}${d.error?.error_data?.details ? ' — ' + d.error.error_data.details : ''}`);
    sent.push({ to: num, id: d.messages?.[0]?.id });
  }
  return { via: cfg.template ? 'template' : 'text', sent, id: sent[0]?.id };
}

async function toCustom(lead, cfg) {
  if (!cfg.url) throw new Error('Не задан адрес своей CRM');
  const r = await fetch(cfg.url, {
    method: cfg.method || 'POST',
    headers: { 'content-type': 'application/json', ...(cfg.token ? { authorization: `Bearer ${cfg.token}` } : {}) },
    body: JSON.stringify({ source: 'internaclinic.kz', ...lead }),
  }).catch(() => { throw new Error('Своя CRM: адрес недоступен'); });
  if (!r.ok) throw new Error(`Своя CRM: HTTP ${r.status}`);
  return await r.json().catch(() => ({ ok: true }));
}

const crmTargets = (settings) => (settings.provider === 'both' ? ['bitrix', 'custom'] : settings.provider === 'none' ? [] : [settings.provider]);
async function dispatch(lead, settings, env) {
  const results = {};
  const targets = crmTargets(settings);
  for (const t of targets) {
    try { results[t] = t === 'bitrix' ? await toBitrix(lead, settings.bitrix || {}) : await toCustom(lead, settings.custom || {}); }
    catch (e) { results[t] = { error: e.message }; }
  }
  // письмо: всегда (mode=always) или когда CRM не ответила / заявки никуда не идут
  const failed = Object.values(results).some((r) => r.error) || !targets.length;
  if (settings.notify?.email && (settings.notify.mode === 'always' || failed)) {
    try { results.email = await toEmail(lead, settings, env || {}, results); } catch (e) { results.email = { error: e.message }; }
  }
  // WhatsApp: на каждую заявку, если канал настроен (уведомление, не CRM — в очередь повторов не попадает)
  if (settings.wa?.phoneId && settings.wa?.to) {
    try { results.whatsapp = await toWhatsApp(lead, settings.wa, env || {}, results); } catch (e) { results.whatsapp = { error: e.message }; }
  }
  return results;
}

async function log(env, entry) {
  const list = (await env.SETTINGS.get('leads', 'json')) || [];
  list.unshift(entry);
  await env.SETTINGS.put('leads', JSON.stringify(list.slice(0, 200)));
}

/* ───────── очередь повторов: если CRM не ответила, заявка ждёт в KV и уходит повторно по расписанию (cron в wrangler.toml) ─────────
 * до 6 попыток с нарастающей паузой (15 мин → 24 ч); письмо-копия уже отправлена при первом сбое, поэтому заявка не теряется в любом случае */
const NOTIFY = ['email', 'whatsapp'];   // каналы-уведомления: не CRM, повторно не отправляются
const RETRY_MAX = 6, RETRY_STEP_MS = [15, 30, 60, 180, 720, 1440].map((m) => m * 60e3);
async function enqueue(env, id, lead, result) {
  const failed = Object.entries(result).filter(([k, r]) => !NOTIFY.includes(k) && r.error).map(([k]) => k);
  if (!failed.length) return;
  const q = (await env.SETTINGS.get('pending', 'json')) || [];
  q.push({ id, lead: { ...lead, resume: undefined }, targets: failed, attempts: 1, nextAt: Date.now() + RETRY_STEP_MS[0], lastError: Object.fromEntries(failed.map((k) => [k, result[k].error])) });
  await env.SETTINGS.put('pending', JSON.stringify(q.slice(-500)));
}
async function retryPending(env) {
  const q = (await env.SETTINGS.get('pending', 'json')) || [];
  if (!q.length) return { checked: 0 };
  const settings = await getSettings(env);
  const now = Date.now(), keep = [], leads = (await env.SETTINGS.get('leads', 'json')) || [];
  let done = 0;
  for (const item of q) {
    if (item.nextAt > now) { keep.push(item); continue; }
    const still = [];
    for (const tgt of item.targets) {
      if (!crmTargets(settings).includes(tgt)) continue; // интеграцию выключили — повторять некуда
      try {
        const r = tgt === 'bitrix' ? await toBitrix(item.lead, settings.bitrix || {}) : await toCustom(item.lead, settings.custom || {});
        const entry = leads.find((l) => l.id === item.id); if (entry) entry.result[tgt] = { ...r, retried: item.attempts };
        done++;
        await tgSend(env, `✅ Заявка с сайта (${esc(leadWhat(item.lead))}) дошла до ${CRM_NAMES[tgt] || tgt} с ${item.attempts + 1}-й попытки.`);
      } catch (e) { item.lastError[tgt] = e.message; still.push(tgt); }
    }
    if (still.length && item.attempts < RETRY_MAX) { keep.push({ ...item, targets: still, attempts: item.attempts + 1, nextAt: now + RETRY_STEP_MS[Math.min(item.attempts, RETRY_STEP_MS.length - 1)] }); }
    else if (still.length) {
      const entry = leads.find((l) => l.id === item.id); if (entry) entry.result.retry = { error: `${RETRY_MAX} попыток не удалось: ${Object.values(item.lastError).join('; ')}` };
      await tgSend(env, `❌ <b>Заявка с сайта так и не дошла до CRM</b> после ${RETRY_MAX} попыток\n${esc(leadWhat(item.lead))}\nОшибка: ${esc(Object.values(item.lastError).join('; '))}\nПерезвоните вручную — телефон в журнале админки.`);
    }
  }
  await env.SETTINGS.put('pending', JSON.stringify(keep));
  await env.SETTINGS.put('leads', JSON.stringify(leads));
  return { checked: q.length, delivered: done, waiting: keep.length };
}

/* ───────── бот-сторож в Telegram ─────────
 * Секрет TG_TOKEN — токен бота от @BotFather. Сервер сам подключает к боту вебхук /tg (при первом запросе или по cron).
 * Первый чат, написавший боту /start, подключается сам; следующие — командой «/start КОД» (код — в админке).
 * Пишет: заявка не дошла до CRM, сайт не открывается / снова работает, новая ошибка у посетителя на странице,
 * сводка каждый день в 9:00 (Алматы). Личных данных пациентов в сообщениях нет — только тип заявки и услуга.
 * Команды: /status — состояние сейчас, /errors — ошибки на страницах за сутки. */
const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const almaty = (t, withDate) => new Intl.DateTimeFormat('ru-RU', { timeZone: 'Asia/Almaty', hour: '2-digit', minute: '2-digit', ...(withDate ? { day: '2-digit', month: '2-digit' } : {}) }).format(new Date(t)).replace(',', '');
const plural = (n, a, b, c) => { const m = n % 10, h = n % 100; return m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 12 || h > 14) ? b : c; };
const tgApi = (env) => `${(env.TG_API || 'https://api.telegram.org').replace(/\/$/, '')}/bot${env.TG_TOKEN}`;
async function tgCall(env, method, body) {
  if (!env.TG_TOKEN) return null;
  const r = await fetch(`${tgApi(env)}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
  return r ? r.json().catch(() => null) : null;
}
const tgState = async (env) => (await env.SETTINGS.get('tg', 'json')) || {};
// список чатов — отдельный ключ на каждого бота: настройка вебхука его никогда не перезаписывает (раньше гонка с устаревшим чтением KV стирала чаты)
const tgBot = (env) => String(env.TG_TOKEN || '').split(':')[0];
async function tgChats(env) {
  const ids = await env.SETTINGS.get('tg-chats:' + tgBot(env), 'json');
  if (ids) return ids;
  const st = await tgState(env); // старый формат: чаты внутри 'tg'
  return st.bot === tgBot(env) && Array.isArray(st.chats) ? st.chats : [];
}
async function tgAddChat(env, chat) {
  const ids = await tgChats(env);
  if (!ids.includes(chat)) await env.SETTINGS.put('tg-chats:' + tgBot(env), JSON.stringify([...ids, chat]));
}
const tgReply = (env, chat_id, text) => tgCall(env, 'sendMessage', { chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true });
async function tgSend(env, text) {
  if (!env.TG_TOKEN) return 0;
  const chats = await tgChats(env);
  for (const id of chats) await tgReply(env, id, text);
  return chats.length;
}
// секрет вебхука и код для новых чатов выводятся из токена: не зависят от KV (KV на разных узлах обновляется с задержкой до минуты)
async function tgKeys(env) {
  const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('interna-tg:' + env.TG_TOKEN)))].map((x) => x.toString(16).padStart(2, '0')).join('');
  return { secret: h.slice(0, 40), code: String(100000 + (parseInt(h.slice(40, 48), 16) % 900000)) };
}
// подключение вебхука: один раз на бота (если токен сменили — подключится заново)
async function tgSetup(env, origin, force) {
  if (!env.TG_TOKEN) return { error: 'Не задан секрет TG_TOKEN' };
  if (!origin) return { error: 'Не задан адрес сервера (WORKER_URL)' };
  const s = await tgState(env), bot = tgBot(env), hook = origin.replace(/\/$/, '') + '/tg';
  if (!force && s.bot === bot && s.hook === hook && s.v === 4) return { ok: true };
  const { secret, code } = await tgKeys(env);
  // секрет всегда передаём заново: повторный setWebhook с теми же данными безопасен
  const d = await tgCall(env, 'setWebhook', { url: hook, secret_token: secret, allowed_updates: ['message'] });
  console.log('tg setWebhook', JSON.stringify({ ok: d?.ok, description: d?.description }));
  if (!d?.ok) return { error: `Telegram: ${d?.description || 'нет ответа'}` };
  await tgCall(env, 'setMyCommands', { commands: [{ command: 'status', description: 'Состояние сайта и заявок' }, { command: 'errors', description: 'Ошибки на страницах за сутки' }, { command: 'seo', description: 'Сайт в поиске: Google, Яндекс, техника' }, { command: 'tips', description: 'Что улучшить в SEO' }] });
  await env.SETTINGS.put('tg', JSON.stringify({ v: 4, bot, hook, code }));
  return { ok: true, setup: true };
}
// раз в 15 минут сверяемся с самим Telegram: если вебхук сброшен или указывает не туда — подключаем заново
async function tgEnsure(env, origin) {
  if (!env.TG_TOKEN || !origin) return;
  const hook = origin.replace(/\/$/, '') + '/tg', info = (await tgCall(env, 'getWebhookInfo', {}))?.result;
  if (info && info.url !== hook) { console.log('tg webhook lost', JSON.stringify({ was: info.url || '' })); await tgSetup(env, origin, true); }
}
// диагностика для /health?tg=1 — без токена и секретов
async function tgInfo(env) {
  if (!env.TG_TOKEN) return { token: false };
  const me = await tgCall(env, 'getMe', {}), info = (await tgCall(env, 'getWebhookInfo', {}))?.result || {};
  const chats = await tgChats(env);
  return { token: true, bot: me?.ok ? '@' + me.result.username : (me?.description || 'нет ответа'), webhook: info.url || '', pending: info.pending_update_count || 0,
    lastError: info.last_error_message || '', lastErrorAt: info.last_error_date ? new Date(info.last_error_date * 1000).toISOString() : '', chats: chats.length };
}

/* заявки: что не дошло до CRM */
const crmErrors = (result) => Object.entries(result).filter(([k, r]) => !NOTIFY.includes(k) && r && r.error);
const CRM_NAMES = { bitrix: 'Битрикс24', custom: 'свою CRM' };
// «Check-up · Базовый» без повтора типа, если услуга уже начинается с него
const leadWhat = (lead) => { const t = TYPES[leadType(lead)], svc = String(lead.service || '').trim(); return !svc ? t : svc.toLowerCase().startsWith(t.toLowerCase()) ? svc : `${t} · ${svc}`; };
async function alertLead(env, lead, result, settings) {
  const errs = crmErrors(result);
  const what = leadWhat(lead);
  if (errs.length) {
    const mail = result.email ? (result.email.error ? 'Копия на почту тоже не ушла.' : 'Копия ушла на почту.') : '';
    return tgSend(env, `⚠️ <b>Заявка с сайта не дошла до ${errs.map(([k]) => CRM_NAMES[k] || k).join(' и ')}</b>\n${esc(what)}\nОшибка: ${esc(errs.map(([, r]) => r.error).join('; '))}\nПовторю сам через 15 минут.${mail ? ' ' + mail : ''}\nДанные заявки — в журнале админки.`);
  }
  if (!crmTargets(settings).length) {
    // заявки никуда не отправляются: напоминаем не чаще раза в 6 часов
    const mon = (await env.SETTINGS.get('mon', 'json')) || {};
    if (Date.now() - (mon.noneAt || 0) < 6 * 3600e3) return 0;
    await env.SETTINGS.put('mon', JSON.stringify({ ...mon, noneAt: Date.now() }));
    return tgSend(env, `⚠️ <b>Заявки с сайта никуда не отправляются</b>\nВ админке выбрано «Никуда» — заявки копятся только в журнале. Последняя: ${esc(what)}.`);
  }
  return 0;
}

/* сайт: открываются ли главные страницы и подключены ли формы к серверу заявок */
const MON_PAGES = ['/', '/checkup/', '/prices/', '/contacts/', '/kk/', '/scripts/site.js'];
async function probe(url) {
  for (let i = 0; i < 2; i++) {
    const r = await fetch(url, { redirect: 'follow', headers: { 'user-agent': 'InternaMonitor/1.0', 'cache-control': 'no-cache' } }).catch(() => null);
    if (r && r.status === 200) return { ok: true, text: url.endsWith('/') ? await r.text().catch(() => '') : (await r.body?.cancel(), '') };
    if (r) await r.body?.cancel();
    if (i === 0) await sleep(4000);
    else return { ok: false, status: r ? r.status : 0 };
  }
}
async function checkSite(env) {
  const base = (env.SITE_URL || 'https://interna-clinic.vercel.app').replace(/\/$/, '');
  const bad = [];
  for (const p of MON_PAGES) {
    const r = await probe(base + p);
    if (!r.ok) bad.push(`${p} — ${r.status ? 'ответ ' + r.status : 'нет ответа'}`);
    else if (p === '/' && !/SITE_API="https?:/.test(r.text)) bad.push('формы не подключены к серверу заявок (нет адреса API на главной)');
  }
  const mon = (await env.SETTINGS.get('mon', 'json')) || {};
  const now = Date.now(), incidents = (mon.incidents || []).filter((x) => now - x.until < 7 * 864e5);
  if (bad.length && !mon.down) {
    mon.down = { since: now, bad };
    await tgSend(env, `🔴 <b>Сайт работает с ошибками</b>\n${esc(base)}\n${bad.map((b) => '• ' + esc(b)).join('\n')}\nНапишу, когда починится.`);
  } else if (!bad.length && mon.down) {
    const mins = Math.max(1, Math.round((now - mon.down.since) / 60e3));
    incidents.push({ since: mon.down.since, until: now });
    mon.down = null;
    await tgSend(env, `🟢 <b>Сайт снова работает</b>\nСбой длился ~${mins} ${plural(mins, 'минуту', 'минуты', 'минут')}.`);
  } else if (bad.length) mon.down.bad = bad;
  await env.SETTINGS.put('mon', JSON.stringify({ ...mon, incidents, checkedAt: now }));
  return { bad };
}

/* ошибки у посетителей: сайт присылает их на /err (без личных данных), здесь — счётчики по видам */
const ERR_IGNORE = /^(Script error\.?|ResizeObserver loop.*|Load failed|cancelled|отменено)$/i;
async function recordError(env, body) {
  const S = (v, n) => String(v ?? '').slice(0, n);
  const kind = body.kind === 'form' ? 'form' : 'js', msg = S(body.msg, 300).trim(), src = S(body.src, 200).replace(/[?#].*$/, ''), line = Number(body.line) || 0;
  if (!msg || ERR_IGNORE.test(msg) || /^(chrome|moz|safari)-extension:|^webkit-masked-url:/.test(src)) return null;
  const errs = (await env.SETTINGS.get('errs', 'json')) || {}, now = Date.now();
  for (const [k, e] of Object.entries(errs)) if (now - e.last > 7 * 864e5) delete errs[k];
  const key = `${kind}|${msg}|${src}:${line}`;
  const e = errs[key] || { kind, msg, src, line, first: now, count: 0, pages: [] };
  if (e.count >= 50) { if (Math.random() > 0.1) return null; e.count += 9; }   // частая ошибка: считаем выборочно, чтобы не тратить записи KV
  e.count++; e.last = now; e.ua = S(body.ua, 160);
  const page = S(body.page, 200); if (page && !e.pages.includes(page) && e.pages.length < 5) e.pages.push(page);
  const alert = !e.alertAt || (kind === 'form' && now - e.alertAt > 30 * 60e3);   // новая ошибка — сразу; несработавшая форма — не чаще раза в 30 минут
  if (alert) e.alertAt = now;
  errs[key] = e;
  const keys = Object.keys(errs); if (keys.length > 100) keys.sort((a, b) => errs[a].last - errs[b].last).slice(0, keys.length - 100).forEach((k) => delete errs[k]);
  await env.SETTINGS.put('errs', JSON.stringify(errs));
  if (!alert) return null;
  const where = `${e.pages.map(esc).join(', ') || '—'}${src ? `\nФайл: ${esc(src.replace(/^https?:\/\/[^/]+/, ''))}${line ? ':' + line : ''}` : ''}`;
  return kind === 'form'
    ? `🧾 <b>Форма на сайте не отправила заявку</b>\n${esc(msg)}\nСтраница: ${where}\nПосетитель увидел просьбу позвонить или написать в WhatsApp.${e.count > 1 ? `\nУже ${e.count} ${plural(e.count, 'раз', 'раза', 'раз')}.` : ''}`
    : `🐞 <b>Новая ошибка на сайте</b>\n<code>${esc(msg)}</code>\nСтраница: ${where}\nБраузер: ${esc(e.ua.replace(/^Mozilla\/5\.0 /, ''))}`;
}

/* /status, /errors и сводка за сутки */
async function leadStats(env, from) {
  const leads = ((await env.SETTINGS.get('leads', 'json')) || []).filter((l) => !l.test && l.at >= from);
  const byType = {}; let failed = 0;
  for (const l of leads) {
    const t = TYPES[leadType(l.lead)]; byType[t] = (byType[t] || 0) + 1;
    if (Object.entries(l.result || {}).some(([k, r]) => !NOTIFY.includes(k) && r && r.error && !(l.result[k] || {}).retried)) failed++;
  }
  return { leads, byType, failed };
}
async function statusText(env) {
  const now = Date.now(), settings = await getSettings(env), mon = (await env.SETTINGS.get('mon', 'json')) || {};
  const pending = ((await env.SETTINGS.get('pending', 'json')) || []).length;
  const day = await leadStats(env, now - 864e5);
  const errs = Object.values((await env.SETTINGS.get('errs', 'json')) || {}).filter((e) => now - e.last < 864e5);
  const crm = crmTargets(settings).map((k) => CRM_NAMES[k] || k).join(' и ');
  return [
    '<b>Состояние сейчас</b>',
    mon.down ? `🔴 Сайт работает с ошибками с ${almaty(mon.down.since)}:\n${mon.down.bad.map((b) => '• ' + esc(b)).join('\n')}` : `🟢 Сайт открывается${mon.checkedAt ? ` (проверка в ${almaty(mon.checkedAt)})` : ''}`,
    crm ? `📨 Заявки уходят в ${crm}` : '⚠️ Заявки никуда не отправляются — в админке выбрано «Никуда»',
    `За сутки заявок: ${day.leads.length}${day.leads[0] ? `, последняя в ${almaty(day.leads[0].at, true)}` : ''}${day.failed ? `, не дошли: ${day.failed}` : ''}`,
    `В очереди повторов: ${pending}`,
    `Ошибок на страницах за сутки: ${errs.length ? errs.reduce((a, e) => a + e.count, 0) + ' (видов: ' + errs.length + ')' : 'нет'}`,
  ].join('\n');
}
async function errorsText(env) {
  const now = Date.now();
  const errs = Object.values((await env.SETTINGS.get('errs', 'json')) || {}).filter((e) => now - e.last < 864e5).sort((a, b) => b.count - a.count).slice(0, 8);
  if (!errs.length) return '✅ За сутки ошибок на страницах не было.';
  return '<b>Ошибки на страницах за сутки</b>\n' + errs.map((e) => `• ${e.kind === 'form' ? '🧾' : '🐞'} <code>${esc(e.msg.slice(0, 140))}</code> — ${e.count} ${plural(e.count, 'раз', 'раза', 'раз')}\n   ${e.pages.map(esc).join(', ')}`).join('\n');
}
async function dailySummary(env) {
  const now = Date.now(), from = now - 864e5, settings = await getSettings(env);
  const { leads, byType, failed } = await leadStats(env, from);
  const pending = ((await env.SETTINGS.get('pending', 'json')) || []).length;
  const mon = (await env.SETTINGS.get('mon', 'json')) || {};
  const inc = (mon.incidents || []).filter((x) => x.until >= from), downMin = inc.reduce((a, x) => a + Math.round((x.until - Math.max(x.since, from)) / 60e3), 0);
  const errs = Object.values((await env.SETTINGS.get('errs', 'json')) || {}).filter((e) => e.last >= from);
  const fresh = errs.filter((e) => e.first >= from);
  const crm = crmTargets(settings).map((k) => CRM_NAMES[k] || k).join(' и ');
  return tgSend(env, [
    `📊 <b>Сводка за сутки</b> · ${almaty(from, true)} → ${almaty(now, true)}`,
    `Заявок: ${leads.length}${leads.length ? ' (' + Object.entries(byType).map(([t, n]) => `${t.toLowerCase()} ${n}`).join(', ') + ')' : ''}`,
    !crm ? '⚠️ Заявки никуда не отправляются — в админке выбрано «Никуда»' : leads.length ? (failed ? `⚠️ До ${crm} не дошли: ${failed}, в очереди повторов: ${pending}` : `✅ Все дошли до ${crm}`) : '',
    mon.down ? `🔴 Сайт сейчас работает с ошибками (с ${almaty(mon.down.since)})` : inc.length ? `🟠 Сайт был недоступен ${inc.length} ${plural(inc.length, 'раз', 'раза', 'раз')}, всего ~${downMin} мин` : '🟢 Сайт работал без сбоев',
    errs.length ? `🐞 Ошибок на страницах: ${errs.reduce((a, e) => a + e.count, 0)}${fresh.length ? `, новых видов: ${fresh.length}` : ''} — подробно /errors` : '🐞 Ошибок на страницах не было',
    ...(await seoSummaryLines(env).catch(() => [])),
  ].filter(Boolean).join('\n')).then(async (n) => {
    if (n && new Date(now + 5 * 3600e3).getUTCDay() === 1) await tgSend(env, await tipsText(env));   // понедельник — советы по SEO на неделю
    return n;
  });
}

/* ───────── админка ───────── */
function authed(req, env) {
  const h = req.headers.get('authorization') || '';
  if (!h.startsWith('Basic ')) return false;
  const [, pass] = atob(h.slice(6)).split(':');
  return !!env.ADMIN_PASSWORD && pass === env.ADMIN_PASSWORD;
}
const needAuth = () => new Response('Требуется вход', { status: 401, headers: { 'www-authenticate': 'Basic realm="Interna Admin"' } });

function adminHtml(s, leads, tg = {}) {
  const v = (x) => (x == null ? '' : String(x).replace(/"/g, '&quot;'));
  const sel = (val) => (s.provider === val ? 'selected' : '');
  const rows = leads.map((l) => `<tr><td>${new Date(l.at).toLocaleString('ru-RU')}</td><td>${l.lead.name || ''}</td><td>${l.lead.phone}</td><td>${TYPES[leadType(l.lead)]}</td><td>${l.lead.service || ''}</td><td>${[l.lead.date, l.lead.time].filter(Boolean).join(' ') || l.lead.slot || ''}</td><td>${Object.entries(l.result).map(([k, r]) => r.error ? `<span class="bad">${k}: ${r.error}</span>` : `<span class="ok">${k} ✓</span>`).join('<br>') || '—'}</td></tr>`).join('');
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Интеграции — Interna Clinic</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Manrope:wght@500;700;800&display=swap">
<style>
body{margin:0;background:#F3FAFE;font-family:Manrope,system-ui,sans-serif;color:#0F2E40}
.wrap{max-width:860px;margin:0 auto;padding:40px 24px}
h1{font-size:26px;margin:0 0 6px}.sub{color:#4A6B80;margin:0 0 28px;font-weight:500}
.card{background:#fff;border:1.5px solid #DBE9F1;border-radius:20px;padding:26px;margin-bottom:18px}
h2{font-size:15px;margin:0 0 16px;letter-spacing:.06em;text-transform:uppercase;color:#0A6DB4}
label{display:block;font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#7E9AAC;margin:14px 0 6px}
input,select{width:100%;padding:12px 14px;border:1.5px solid #DBE9F1;border-radius:12px;font:inherit;font-weight:600;color:#0F2E40}
input:focus,select:focus{outline:none;border-color:#009EE9;box-shadow:0 0 0 4px rgba(0,158,233,.14)}
.row{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.btn{display:inline-flex;align-items:center;gap:8px;border:none;border-radius:999px;padding:13px 24px;font:inherit;font-weight:800;cursor:pointer;background:#009EE9;color:#fff}
.btn.line{background:#fff;color:#0A6DB4;border:1.5px solid #DBE9F1}
.hint{font-size:12.5px;color:#7E9AAC;font-weight:500;margin:6px 0 0}
.badge{display:inline-block;border-radius:999px;padding:4px 12px;font-size:12px;font-weight:800;background:#DCF2FC;color:#0A6DB4}
table{width:100%;border-collapse:collapse;font-size:13px}td,th{padding:9px 8px;border-bottom:1px solid #DBE9F1;text-align:left;vertical-align:top}th{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#7E9AAC}
.ok{color:#1F8A5B;font-weight:700}.bad{color:#B4342C;font-weight:700}
#msg{margin-top:14px;font-weight:700}
.prov{display:none}.prov.on{display:block}
</style></head><body><div class="wrap">
<h1>Интеграции</h1><p class="sub">Куда сайт отправляет заявки с формы записи. Сайт от CRM не зависит — меняйте здесь, код трогать не нужно.</p>
<form id="f" class="card">
  <h2>Куда отправлять заявки</h2>
  <select name="provider" id="provider">
    <option value="none" ${sel('none')}>Никуда (только журнал ниже)</option>
    <option value="bitrix" ${sel('bitrix')}>Битрикс24</option>
    <option value="custom" ${sel('custom')}>Своя CRM клиники</option>
    <option value="both" ${sel('both')}>И в Битрикс24, и в свою CRM</option>
  </select>
  <div class="prov" data-p="bitrix both">
    <h2 style="margin-top:22px">Битрикс24</h2>
    <label>Входящий вебхук (Разработчикам → Другое → Входящий вебхук, права crm)</label>
    <input name="bitrix.webhook" value="${v(s.bitrix?.webhook)}" placeholder="https://portal.bitrix24.kz/rest/1/xxxxxxxx">
    <div class="row"><div><label>ID ответственного</label><input name="bitrix.assignedById" value="${v(s.bitrix?.assignedById)}" placeholder="1"></div><div><label>Источник (SOURCE_ID)</label><input name="bitrix.sourceId" value="${v(s.bitrix?.sourceId || 'WEB')}"></div></div>
  </div>
  <div class="prov" data-p="custom both">
    <h2 style="margin-top:22px">Своя CRM</h2>
    <label>Адрес приёма заявок (POST JSON)</label>
    <input name="custom.url" value="${v(s.custom?.url)}" placeholder="https://crm.internaclinic.kz/api/leads">
    <label>Токен (Bearer)</label>
    <input name="custom.token" value="${v(s.custom?.token)}" placeholder="секретный ключ">
    <p class="hint">Тело запроса: { name, phone, service, type, date, time, contact, slot, format, page, utm_* , source: "internaclinic.kz" }</p>
  </div>
  <h2 style="margin-top:22px">Уведомления</h2>
  <div class="row"><div><label>E-mail для копии заявки</label><input name="notify.email" value="${v(s.notify?.email)}" placeholder="info@internaclinic.kz"></div><div><label>Когда слать письмо</label><select name="notify.mode"><option value="fail" ${s.notify?.mode !== 'always' ? 'selected' : ''}>Только если CRM не ответила</option><option value="always" ${s.notify?.mode === 'always' ? 'selected' : ''}>На каждую заявку</option></select></div></div>
  <p class="hint">Письмо уходит через Resend (секрет RESEND_API_KEY) или, без ключа, через formsubmit.co — адрес нужно один раз подтвердить по письму-активации.</p>
  <div class="row"><div><label>WhatsApp для кнопок на сайте</label><input name="notify.whatsapp" value="${v(s.notify?.whatsapp)}" placeholder="+77007110550"></div></div>
  <h2 style="margin-top:22px">Заявки в WhatsApp администратора (Cloud API)</h2>
  <div class="row"><div><label>Phone number ID (Meta → WhatsApp → API Setup)</label><input name="wa.phoneId" value="${v(s.wa?.phoneId)}" placeholder="123456789012345"></div><div><label>Кому слать — номера через запятую</label><input name="wa.to" value="${v(s.wa?.to)}" placeholder="77007110550, 77016210515"></div></div>
  <div class="row"><div><label>Имя шаблона (Utility, 4 параметра)</label><input name="wa.template" value="${v(s.wa?.template)}" placeholder="lead_site"></div><div><label>Язык шаблона</label><input name="wa.lang" value="${v(s.wa?.lang || 'ru')}" placeholder="ru"></div></div>
  <p class="hint">Токен — секрет <code>WA_TOKEN</code> (постоянный токен системного пользователя Meta). Сообщение уходит на каждую заявку сразу, независимо от CRM; если CRM не ответила, в сообщении будет пометка. Без шаблона отправляется обычный текст — WhatsApp доставит его только в течение 24 часов после того, как получатель сам написал на номер клиники.</p>
  <div style="display:flex;gap:10px;margin-top:22px;flex-wrap:wrap"><button class="btn" type="submit">Сохранить</button><button class="btn line" type="button" id="test">Отправить тестовую заявку</button></div>
  <div id="msg"></div>
</form>
<div class="card"><h2>Бот-сторож в Telegram</h2>
<p class="sub" style="margin:0 0 14px">${tg.token ? (tg.chats ? `Подключён, чатов: <b>${tg.chats}</b>. Чтобы добавить ещё чат, напишите боту <code>/start ${tg.code}</code>.` : 'Токен задан. Напишите боту <code>/start</code> — первый чат подключится сам.') : 'Не настроен: создайте бота в @BotFather и задайте секрет <code>TG_TOKEN</code> (npx wrangler secret put TG_TOKEN).'}</p>
<button class="btn line" type="button" id="tgtest" ${tg.token ? '' : 'disabled'}>Проверить Telegram</button><div id="tgmsg" style="margin-top:12px;font-weight:700"></div></div>
<div class="card"><h2>Последние заявки <span class="badge">${leads.length}</span></h2>
<div style="overflow:auto"><table><thead><tr><th>Когда</th><th>Имя</th><th>Телефон</th><th>Тип</th><th>Услуга</th><th>Время</th><th>Доставка</th></tr></thead><tbody>${rows || '<tr><td colspan="7" style="color:#7E9AAC">Пока нет заявок</td></tr>'}</tbody></table></div></div>
</div>
<script>
const f=document.getElementById('f'),p=document.getElementById('provider'),msg=document.getElementById('msg');
const show=()=>document.querySelectorAll('.prov').forEach(d=>d.classList.toggle('on',d.dataset.p.split(' ').includes(p.value)));p.onchange=show;show();
const collect=()=>{const o={provider:p.value,bitrix:{},custom:{},notify:{},wa:{}};for(const el of f.querySelectorAll('[name]')){const [a,b]=el.name.split('.');if(b)o[a][b]=el.value.trim();}return o;};
f.onsubmit=async e=>{e.preventDefault();msg.textContent='Сохраняю…';const r=await fetch('/admin/save',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(collect())});msg.textContent=r.ok?'✓ Сохранено':'Ошибка сохранения';};
document.getElementById('tgtest').onclick=async()=>{const m=document.getElementById('tgmsg');m.textContent='Отправляю…';const d=await (await fetch('/admin/tg',{method:'POST'})).json();m.innerHTML=d.ok?(d.chats?'<span class="ok">✓ Сообщение ушло в чатов: '+d.chats+'</span>':'Бот подключён, но чатов нет — напишите боту /start'):'<span class="bad">'+d.error+'</span>';};
document.getElementById('test').onclick=async()=>{msg.textContent='Отправляю тест…';const r=await fetch('/admin/test',{method:'POST'});const d=await r.json();msg.innerHTML=Object.entries(d.result||{}).map(([k,v])=>v.error?'<span class="bad">'+k+': '+v.error+'</span>':'<span class="ok">'+k+' ✓ id '+(v.id||'')+'</span>').join('<br>')||'Провайдер не выбран — заявка только в журнале';setTimeout(()=>location.reload(),1500);};
</script></body></html>`;
}

import { seoTick, seoRunNow, seoHealth, seoSummaryLines, seoText, tipsText, gscVerify } from './seo.js';

/* ───────── роутер ───────── */
export default {
  async scheduled(ev, env, ctx) {
    ctx.waitUntil((async () => {
      await tgSetup(env, env.WORKER_URL).catch(() => null);
      await tgEnsure(env, env.WORKER_URL).catch(() => null);
      await retryPending(env);
      if (ev.cron === '0 4 * * *') await dailySummary(env);   // 9:00 по Алматы
      else { await checkSite(env); await seoTick(env, ev.scheduledTime, (t) => tgSend(env, t)).catch((e) => console.log('seo', e?.message)); }
    })());
  },
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const C = cors(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: C });
    if (env.TG_TOKEN && path !== '/tg') ctx.waitUntil(tgSetup(env, url.origin).catch(() => null));

    // ошибки у посетителей (text/plain — без предварительного CORS-запроса)
    if (path === '/err' && req.method === 'POST') {
      const raw = await req.text().catch(() => '');
      let body = null; try { body = raw.length < 4000 ? JSON.parse(raw) : null; } catch (_) {}
      if (body) { const text = await recordError(env, body); if (text) ctx.waitUntil(tgSend(env, text)); }
      return new Response(null, { status: 204, headers: C });
    }

    // Telegram: команды бота (вебхук с секретным заголовком)
    if (path === '/tg' && req.method === 'POST') {
      if (!env.TG_TOKEN || req.headers.get('x-telegram-bot-api-secret-token') !== (await tgKeys(env)).secret) return json({ ok: false }, 403);
      const chats = await tgChats(env), { code } = await tgKeys(env);
      const m = (await req.json().catch(() => ({}))).message;
      if (!m?.chat) return json({ ok: true });
      const chat = m.chat.id, text = String(m.text || '').trim(), cmd = text.split(/[\s@]/)[0].toLowerCase(), known = chats.includes(chat);
      if (cmd === '/start') {
        const arg = text.split(/\s+/)[1] || '';
        if (known) await tgReply(env, chat, 'Этот чат уже подключён. /status — состояние сейчас.');
        else if (!chats.length || arg === code) {
          await tgAddChat(env, chat);
          await tgReply(env, chat, '✅ <b>Бот-сторож сайта Interna Clinic подключён</b>\nБуду писать сюда, если заявка не дошла до CRM, сайт перестал открываться, у посетителя сломалась страница или что-то угрожает позициям в поиске, и каждый день в 9:00 присылать сводку.\n\n/status — состояние сейчас\n/errors — ошибки на страницах за сутки\n/seo — сайт в поиске\n/tips — что улучшить в SEO');
        } else await tgReply(env, chat, 'Чтобы подключить этот чат, отправьте /start и код из админки сайта, например: /start 123456');
      } else if (known && cmd === '/status') await tgReply(env, chat, await statusText(env));
      else if (known && cmd === '/errors') await tgReply(env, chat, await errorsText(env));
      else if (known && cmd === '/seo') await tgReply(env, chat, await seoText(env));
      else if (known && cmd === '/tips') await tgReply(env, chat, await tipsText(env));
      else if (known && cmd.startsWith('/')) await tgReply(env, chat, '/status — состояние сейчас\n/errors — ошибки на страницах за сутки\n/seo — сайт в поиске\n/tips — что улучшить в SEO');
      else if (cmd.startsWith('/')) await tgReply(env, chat, chats.length ? 'Этот чат не подключён. Отправьте /start и код из админки сайта.' : 'Этот чат не подключён. Отправьте /start — и бот начнёт писать сюда.');
      return json({ ok: true });
    }

    if (path === '/health') return json({ ok: true, ts: Date.now(), pending: ((await env.SETTINGS.get('pending', 'json')) || []).length, ...(url.searchParams.has('tg') ? { tg: await tgInfo(env) } : {}), ...(url.searchParams.get('seo') === 'verify' ? { seo: await gscVerify(env).catch((e) => ({ err: e.message })) } : url.searchParams.get('seo') === 'run' ? { seo: await seoRunNow(env, (t) => tgSend(env, t)) } : url.searchParams.has('seo') ? { seo: await seoHealth(env) } : {}) }, 200, C);
    if (path === '/retry' && req.method === 'POST' && authed(req, env)) return json(await retryPending(env), 200, C);

    if (path === '/lead' && req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      const phone = String(body.phone || '').replace(/[^\d+]/g, '');
      if (phone.replace(/\D/g, '').length < 10) return json({ ok: false, error: 'phone' }, 400, C);
      if (!body.agree) return json({ ok: false, error: 'consent' }, 400, C);
      if (body.website) return json({ ok: true }, 200, C); // honeypot для ботов
      const S = (v, n) => String(v || '').slice(0, n);
      // ID заявки от страницы: повтор той же заявки (двойное нажатие, повтор после сбоя сети) не создаёт второй лид
      const leadId = /^[\w-]{8,64}$/.test(String(body.lead_id || '')) ? String(body.lead_id) : '';
      if (leadId && await env.SETTINGS.get('lid:' + leadId)) return json({ ok: true, dup: true }, 200, C);
      const ip = req.headers.get('cf-connecting-ip') || '';
      if (String(body.type) === 'gastro') {
        // рекламный лендинг: строгая проверка на сервере и не больше 8 заявок с одного адреса за 10 минут
        const digits = phone.replace(/\D/g, '');
        if (!(digits.length === 11 && /^77/.test(digits))) return json({ ok: false, error: 'phone' }, 400, C);
        if (!String(body.name || '').trim()) return json({ ok: false, error: 'name' }, 400, C);
        if (!['stomach', 'liver', 'intestine'].includes(String(body.direction_id))) return json({ ok: false, error: 'direction' }, 400, C);
        if (ip) {
          const rk = 'rl:' + ip, n = Number(await env.SETTINGS.get(rk)) || 0;
          if (n >= 8) return json({ ok: false, error: 'rate' }, 429, C);
          ctx.waitUntil(env.SETTINGS.put(rk, String(n + 1), { expirationTtl: 600 }));
        }
      }
      const resume = body.resume && typeof body.resume.data === 'string' && body.resume.data.length < 7.2e6 ? body.resume : null; // ≤ 5 МБ файла в base64
      const lead = { name: S(body.name, 120), phone, service: S(body.service, 120), type: S(body.type, 20), date: S(body.date, 20), time: S(body.time, 40), contact: S(body.contact, 20), slot: S(body.slot, 60), format: S(body.format, 40),
        position: S(body.position, 120), message: S(body.message, 2000), resumeName: resume ? S(resume.name, 120).replace(/[^\w.\-а-яёА-ЯЁәғқңөұүһіӘҒҚҢӨҰҮҺІ ]/g, '_') : '', resume: resume ? resume.data : undefined,
        page: S(body.page, 200), referrer: S(body.referrer, 300), utm_source: S(body.utm_source, 100), utm_medium: S(body.utm_medium, 100), utm_campaign: S(body.utm_campaign, 100), utm_content: S(body.utm_content, 200), utm_term: S(body.utm_term, 200), gclid: S(body.gclid, 120), gbraid: S(body.gbraid, 120), wbraid: S(body.wbraid, 120), yclid: S(body.yclid, 120), ymclid: S(body.ymclid, 120), fbclid: S(body.fbclid, 300), ttclid: S(body.ttclid, 120), utm_id: S(body.utm_id, 100),
        source: S(body.source, 80), medium: S(body.medium, 40), source_by: S(body.source_by, 20), landing: S(body.landing, 500), attr_date: /^\d{4}-\d{2}-\d{2}$/.test(body.attr_date || '') ? body.attr_date : '', visit_source: S(body.visit_source, 120),
        direction: S(body.direction, 60), direction_first: S(body.direction_first, 60), lead_id: leadId, lang: body.lang === 'kk' ? 'kk' : '', url: S(body.url, 500), consent_text: S(body.consent_text, 300), ip };
      const settings = await getSettings(env);
      const result = await dispatch(lead, settings, env);
      if (result.bitrix?.id) ctx.waitUntil(commentDeal(lead, result.bitrix.id, settings.bitrix || {}));
      ctx.waitUntil(alertLead(env, lead, result, settings).catch(() => null));
      const id = leadId || crypto.randomUUID();
      const stored = { ...lead, resume: undefined };
      await log(env, { id, at: Date.now(), lead: stored, result });
      await enqueue(env, id, stored, result);
      // заявка сохранена (и при сбое CRM стоит в очереди повторов) — повтор с тем же ID больше не отправляется; ID помним 30 дней
      if (leadId) await env.SETTINGS.put('lid:' + leadId, '1', { expirationTtl: 30 * 86400 });
      const delivered = Object.entries(result).filter(([k]) => !NOTIFY.includes(k)).every(([, r]) => !r.error) || !result.email?.error;
      return json({ ok: delivered || settings.provider === 'none', result }, 200, C);
    }

    if (path === '/slots' && req.method === 'GET') {
      // Этап 2: здесь проксируем свободные окна из CRM. Пока — демо-слоты, сайт умеет их рисовать.
      const now = new Date(); const pad = (n) => String(n).padStart(2, '0');
      const slots = [1, 3, 5, 25, 27, 30].map((h) => { const d = new Date(now.getTime() + h * 3600e3); return { time: `${pad(d.getHours())}:${pad(Math.round(d.getMinutes() / 15) * 15 % 60)}`, day: h < 24 ? 'сегодня' : 'завтра', iso: d.toISOString() }; });
      return json({ demo: true, slots }, 200, C);
    }


    /* ── OAuth для Decap CMS (GitHub): /auth → GitHub → /callback → токен в окно админки ── */
    if (path === '/auth') {
      if (!env.GITHUB_CLIENT_ID) return json({ error: 'GITHUB_CLIENT_ID не задан' }, 500);
      const u = new URL('https://github.com/login/oauth/authorize');
      u.searchParams.set('client_id', env.GITHUB_CLIENT_ID); u.searchParams.set('scope', 'repo,user'); u.searchParams.set('state', crypto.randomUUID());
      return Response.redirect(u.toString(), 302);
    }
    if (path === '/callback') {
      const code = url.searchParams.get('code');
      const r = await fetch('https://github.com/login/oauth/access_token', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code }) });
      const d = await r.json().catch(() => ({ error: 'bad_response' }));
      const msg = d.error ? `error:${JSON.stringify(d)}` : `success:${JSON.stringify({ token: d.access_token, provider: 'github' })}`;
      const html = `<!doctype html><meta charset="utf-8"><title>Вход…</title><p style="font:600 15px system-ui;padding:24px">Входим в админку…</p><script>
        (function(){ function send(e){ window.opener.postMessage('authorization:github:${msg.replace(/'/g, "\\'")}', e.origin); window.removeEventListener('message', send); window.close(); }
        window.addEventListener('message', send, false); window.opener.postMessage('authorizing:github', '*'); })();</script>`;
      return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
    }

    if (path.startsWith('/admin')) {
      if (!authed(req, env)) return needAuth();
      if (path === '/admin' && req.method === 'GET') {
        const s = await getSettings(env); const leads = ((await env.SETTINGS.get('leads', 'json')) || []).slice(0, 50);
        return new Response(adminHtml(s, leads, { token: !!env.TG_TOKEN, chats: (await tgChats(env)).length, code: env.TG_TOKEN ? (await tgKeys(env)).code : '' }), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
      }
      if (path === '/admin/save' && req.method === 'POST') { const s = await req.json(); await env.SETTINGS.put('integrations', JSON.stringify(s)); return json({ ok: true }); }
      if (path === '/admin/test' && req.method === 'POST') {
        const settings = await getSettings(env);
        const lead = { name: 'Тест с сайта', phone: '+77000000000', service: 'Проверка интеграции', slot: 'сейчас', page: '/admin', format: '', type: 'visit', contact: 'WhatsApp' };
        const result = await dispatch(lead, settings, env); await log(env, { at: Date.now(), lead, result, test: true });
        return json({ ok: true, result });
      }
      if (path === '/admin/log') return json((await env.SETTINGS.get('leads', 'json')) || []);
      if (path === '/admin/tg' && req.method === 'POST') {
        const r = await tgSetup(env, url.origin, true);
        if (r.error) return json({ ok: false, error: r.error });
        const n = await tgSend(env, '🔔 Проверка связи из админки сайта. Всё работает.\n\n' + await statusText(env));
        return json({ ok: true, chats: n });
      }
    }
    return json({ error: 'not found' }, 404, C);
  },
};
