// Общие настройки сайта и хелперы данных
import site from '../data/site.json';

// Контакты и реквизиты — в src/data/site.json (правятся в админке, раздел «Контакты»); ссылку для звонка собираем из номера
export const SITE = { ...site, phoneHref: 'tel:+' + site.phone.replace(/\D/g, '') };

/** Аналитика и подтверждения прав — перенесено с сайта на Tilda (15.12.2026). Счётчики работают только на hosts.
 *  GTM-PTJXGG7 внутри грузит GA4 G-180C5NQLNH, Метрику 99333914, пиксель Meta и Ringostat; события: ссылки tel/whatsapp/соцсети и submit_form. */
export const ANALYTICS = {
  hosts: ['internaclinic.kz', 'www.internaclinic.kz'],
  gtm: 'GTM-PTJXGG7',
  ymId: import.meta.env.PUBLIC_YM_ID || '90942940',
  bitrixCallTracker: 'https://cdn-ru.bitrix24.kz/b23661218/crm/tag/call.tracker.js',
  googleVerification: ['8qb1LqzKVkwGmNMx48FdFZHq2jLU05uCNfLuCEbnxgY', 'K4J8_qjNrPXoqi03CmHR_-OXBoZOSUDUg4-SZngFs-g'],
  yandexVerification: ['18b49460fb448a0d'], // Яндекс Вебмастер, meta-тег (аккаунт Yume, добавлен 15.12.2026)
};

/** Ключ картинки из данных прототипа → путь в public/images */
export const img = (key) => (key === 'logo' ? '/images/logo.png' : key === 'og' || key.startsWith('og/') ? `/images/${key}.jpg` : `/images/${key}.webp`);

export const SLOTS = [['14:30', 'сегодня'], ['16:00', 'сегодня'], ['09:15', 'завтра'], ['11:00', 'завтра'], ['13:45', 'завтра'], ['18:20', 'завтра']];

export const CATS = { all: 'Все', gastro: 'Гастроэнтерологи', endo: 'Эндокринологи', cardio: 'Кардиологи', endoscopy: 'Эндоскописты', uzi: 'Врачи УЗИ', kids: 'Детские', other: 'Другие специалисты' };

// пометки отделений у врача: «Interna Clinic» — принимает взрослых, «Interna KIDS» — детей; врач только с детской подписью («Педиатр», «Детский …») — только KIDS
export const units = (d) => {
  const kidsOnly = (d.r || '').split(/,|·/).every((p) => /^\s*(педиатр|детск)/i.test(p));
  return [...(kidsOnly ? [] : ['Interna Clinic']), ...(d.kids || d.cat === 'kids' ? ['Interna KIDS'] : [])];
};

export const NAV = [
  ['/services', 'Услуги'], ['/doctors', 'Врачи'], ['/checkup', 'Check-up'], ['/kids', 'Interna KIDS'], ['/prices', 'Цены'],
  ['/patient', 'Пациенту'], ['/about', 'О клинике'], ['/media', 'Блог'],
];

/** Позиции прайса, которые клиника просит показывать первыми в своём разделе (остальные — по алфавиту) */
export const PRICE_FIRST = [/^Рентген лёгкие\/ ОГК/];
export const priceRank = (name) => { const i = PRICE_FIRST.findIndex((re) => re.test(name)); return i < 0 ? PRICE_FIRST.length : i; };

/** Акции: активны, пока не наступил день после даты `until` (YYYY-MM-DD); без даты — бессрочно */
const GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
export const activePromos = (items) => { const today = new Date().toISOString().slice(0, 10); return (items || []).filter((p) => !p.hidden && (!p.until || p.until >= today)); };
export const untilLabel = (p) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(p?.until || ''); return m ? `До ${+m[3]} ${GEN[+m[2] - 1]}` : 'Акция'; };

// Выделение в текстах клиники: ==фраза== — маркер (жёлтым отмечено в документе клиники), **фраза** — полужирный.
// Текст сначала экранируется, поэтому результат можно отдавать в set:html. plain — то же без разметки (JSON-LD, meta).
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const hl = (s) => esc(s).replace(/==(.+?)==/g, '<mark class="hl">$1</mark>').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
export const plain = (s) => String(s ?? '').replace(/==|\*\*/g, '');
