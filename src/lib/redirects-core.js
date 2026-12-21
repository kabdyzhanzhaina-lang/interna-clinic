// Логика карты редиректов без импорта данных — её же использует scripts/make-vercel-redirects.mjs (Node) для vercel.json.
// Карта старых адресов Tilda → новые страницы. Используется для страниц-заглушек с редиректом и для фильтра sitemap.

const strip = (u) => u.replace(/^https?:\/\/[^/]+\//, '').replace(/\/+$/, '');

// Страницы, которые на новом сайте живут по тому же адресу — заглушка не нужна
const SAME = new Set(['media', 'contacts', 'prepare', 'faq', 'checkup', 'kids', 'about', 'doctors', 'prices', 'services', 'legal', 'promo', 'reviews']);

// Адресные исключения для старых страниц Tilda (аудит 21.12.2026).
const DIRECT = {
  'cal_nevro': '/uslugi/nevro',
  'service/tproduct/792558664-357427005051-uzdg-sosudov-shei': '/uslugi/uzdg-head',
  'ultra/tproduct/698008011-357427005051-uzdg-sosudov-shei': '/uslugi/uzdg-head',
  'calculated/tproduct/695597023-761260174291-fibroskan-pecheni-selezyonki': '/service/fibroscan',
  'ultra/tproduct/698008011-201599776181-ehokardiografiya': '/service/ultrasound',
  'cal_inf': '/uslugi/infection',
  'proccab/tproduct/698008443-897738999821-vnutrivennaya-inektsiya': '/uslugi/proccab',
  'calculated/tproduct/695597023-784820035391-fibroskan-selezenki-dopolnitelno-k-obsle': '/service/fibroscan',
  'ultra/tproduct/357427005051-uzdg-sosudov-shei': '/uslugi/uzdg-head',
  'ultra/tproduct/698008011-330572194971-uzdg-sosudov-nizhnih-konechnostei-arteri': '/uslugi/uzdg-legs',
  'service/tproduct/792558353-599595341801-sutochnaya-ph-impedansomitriya': '/uslugi/ph-metr',
  'proccab/tproduct/551338158491-zabor-krovi': '/prices',
  'proccab/tproduct/698008443-758123919401-allergoproba-na-preparati': '/uslugi/proccab',
  'service/tproduct/831745577281-uzi-myagkih-tkanei-odna-zona': '/service/ultrasound',
  'tproduct/1-386297251861-uzi-kishechnika': '/service/ultrasound',
  'lab': '/prices',
  'childendo/tproduct/698011810-438982478841-shkola-diabeta-gruppovie-zanyatiya-3-dny': '/kids/shkola-diabeta-dlya-detei-i-roditelei',
  'hepatologist/tproduct/697937383-761260174291-fibroskan-pecheni-selezyonki': '/service/fibroscan',
  'endoscopist/tproduct/698004895-495750102481-dihatelnii-test-na-helicobacter-pylori': '/service/fgds',
  'urologist/tproduct/698010458-204342107061-pervichnii-priem-urologa': '/uslugi/urologist',
  'tproduct/1-502823683131-uzi-obp-pechen-podzheludochnaya-zheleza': '/service/ultrasound',
  'tproduct/1-802047648331-konsultatsiya-psihologapsihoterapevta': '/uslugi/psychologist',
  'hepatologist/tproduct/697937383-784820035391-fibroskan-selezenki-dopolnitelno-k-obsle': '/service/fibroscan',
  'ginecologist/tproduct/698012337-887464780351-pervichnii-priem-ginekologa': '/uslugi/ginecologist',
  'ginecologist/tproduct/698012337-800051575901-provedenie-medikamentoznogo-aborta-lekar': '/prices',
  'lab/tproduct/698014875-830419488361-diagnostika-vospalitelnih-zabolevanii-ki': '/prices',
  'lab/tproduct/670374650-833492114921-antineitrofilnie-tsitoplazmaticheskie-an': '/prices',
  'gastroenterologist/tproduct/697936101-212347809941-pervichnii-priem-gastroenterologa': '/service/gastro',
  'lab/tproduct/670374650-406755125711-mazok-na-stepen-chistoti-s-okrashivaniem': '/prices',
  'gematologist/tproduct/698010237-786143111771-povtornii-priem-gematologa': '/uslugi/gematologist',
  'tproduct/1-129217937611-pervichnii-priem-gepatologa': '/service/gastro',
  'price/tproduct/670375768-174188103141-povtornii-priem-revmatologa': '/uslugi/revmo',
  'lab/tproduct/698014875-295606966331-iod-v-sivorotke': '/prices',
  'interna_team/tproduct/699923219-817505536361-nersesov-aleksandr-vitalevich': '/doctor/nersesov',
  'proccab/tproduct/698008443-226180156511-vstruino-vnutrivenno-inektsiya': '/uslugi/proccab',
};
const REMOVED = [
  'tproduct/1-740518224561-lyamblii-antitela-igg-k-lyambliyam-ifa',
  'lab/tproduct/698014875-799104302661-gepatit-s-genotipirovanie-hcv-ptsr',
  'lab/tproduct/670374650-146930298191-estrogeni-3-pokazatelya-v-krovi',
  'lab/tproduct/670374650-818139180171-glikozilirovannii-gemoglobin',
  'lab/tproduct/670374650-606613975371-bak-posev-kala-na-st-aureus-s-opredeleni',
  'coloproctologist/tproduct/698012449-879091995841-perevyazka',
  'lab/tproduct/670374650-954924026381-panel-allergenov-pleseni-1-mp-1-penicill',
  'lab/tproduct/698014875-603814681271-kalii-k',
  'lab/tproduct/698014875-816034668961-sifilis-antitela-ig-m-k-treponema-pallid',
  'tech',
  'ginecologist/tproduct/698012337-226766901521-perevyazka-drenirovannoi-posleoperatsion',
];

export function buildRedirectMap({ base, extra, media, kids }) {
  const m = new Map();
  const add = (from, to) => { const f = strip(from); if (f && !SAME.has(f) && f !== to.replace(/^\//, '')) m.set(f, to); };
  for (const [from, to] of base) add(from, to);
  for (const slug of Object.keys(extra)) add(slug, `/uslugi/${slug}`);
  for (const a of media) if (a.url) add(a.url, `/article/${a.id}`);
  for (const s of kids.services) if (s.src) add(s.src, `/kids/${s.id}`);
  // разделы старого сайта
  const MISC = {
    'about-us': '/about', team: '/doctors', interna_team: '/doctors', teamold: '/doctors', service: '/services', price: '/prices', calculated: '/prices',
    consult_dr: '/prices', endoscopy_menu: '/prices', ultra_menu: '/prices', function_dia: '/prices', species: '/prices',
    'women-checkup': '/checkup', 'cardio-checkup': '/checkup', 'endocrinology-checkup': '/checkup', packet: '/checkup',
    oferta: '/legal', rulse: '/legal', page133270433: '/legal', 'page133270433.html': '/legal', page50293545: '/kk/uslugi/baloon', 'page50293545.html': '/kk/uslugi/baloon',
    thesis: '/about', academy: '/about', contacts_old: '/contacts', taplink: '/contacts', tapacademy: '/about', feedback: '/reviews',
    cal_tera: '/contacts', cal_proc: '/contacts', cal_gastro: '/contacts', cal_cardio: '/contacts', cal_uro: '/contacts', endo_cal: '/contacts', cal_ultra: '/contacts', fibro_cal: '/service/fibroscan', interna_cal_team: '/doctors',
  };
  for (const [f, t] of Object.entries(MISC)) add(f, t);
  for (const [from, to] of Object.entries(DIRECT)) add(from, to);
  for (const from of REMOVED) m.delete(from);
  return m;
}


// Шаблонные 301 для карточек товаров/статей Tilda (/раздел/tproduct/...) — страницы, которых нет в map. Идут после точных правил (порядок важен).
// :rest(.*) ловит адрес и со слэшем, и без. Конкретные карточки врачей/услуг — в src/data/redirects.json.
export const PATTERN_REDIRECTS = [
  ['/service/tproduct/:rest(792558664-.*)', '/service/ultrasound/'],
  ['/service/tproduct/:rest(792558795-.*)', '/uslugi/station/'],
  ['/service/tproduct/:rest(792558994-.*)', '/uslugi/cardio_dia/'],
  ['/service/tproduct/:rest(792559012-.*)', '/service/fibroscan/'],
  ['/service/tproduct/:rest(792558353-.*)', '/uslugi/endoscopist/'],
  ['/service/tproduct/:rest(.*)', '/services/'],
  ['/calculated/tproduct/:rest(.*)', '/prices/'],
  // карточки, которых нет в текущей карте Tilda, но есть трафик в Search Console (15.12.2026)
  ['/cardio_dia/tproduct/:rest(.*)', '/uslugi/cardio_dia/'],
  ['/nefro/tproduct/:rest(.*)', '/uslugi/nefro/'],
  ['/checkup/tproduct/:rest(.*)', '/checkup/'],
  ['/tproduct/:rest(.*)', '/doctors/'],
  ['/interna_team/tproduct/:rest(.*)', '/doctors/'],
  ['/team/tproduct/:rest(.*)', '/doctors/'],
  ['/kids/tproduct/:rest(.*)', '/kids/'],
  ['/procfree/tproduct/:rest(.*)', '/uslugi/proccab/'],
  ['/ultra/tproduct/:rest(.*)', '/uslugi/ultra/'],
  ['/ultrasound/tproduct/:rest(.*)', '/service/ultrasound/'],
  ['/allergy/tproduct/:rest(.*)', '/uslugi/allergy/'],
  ['/childendo/tproduct/:rest(.*)', '/uslugi/childendo/'],
  ['/childgastro/tproduct/:rest(.*)', '/uslugi/childgastro/'],
  ['/coloproctologist/tproduct/:rest(.*)', '/services/'],
  ['/hepatologist/tproduct/:rest(.*)', '/service/gastro/'],
  ['/inbody/tproduct/:rest(.*)', '/uslugi/inbody/'],
  ['/psychologist/tproduct/:rest(.*)', '/uslugi/psychologist/'],
  ['/sudoscan/tproduct/:rest(.*)', '/prices/'],
  ['/surgeon/tproduct/:rest(.*)', '/uslugi/surgeon/'],
  ['/tpost/:rest(.*)', '/media/']
];

/** Карта → список редиректов для vercel.json (общий для scripts/make-vercel-redirects.mjs и админки) */
export function vercelRedirects(map) {
  // адрес назначения со слэшем (trailingSlash: true), якорь — после него
  const dest = (to) => { const [path, hash] = to.split('#'); return (path.endsWith('/') ? path : path + '/') + (hash ? '#' + hash : ''); };
  const esc = (p) => p.replace(/([()[\]{}:*+?.])/g, '\\$1');   // спецсимволы path-to-regexp в старых адресах
  const redirects = [];
  for (const [from, to] of map) {
    const d = dest(to);
    if (`/${from}/` === d.split('#')[0]) continue;
    redirects.push({ source: '/' + esc(from), destination: d, statusCode: 301 });
    if (!/\.[a-z0-9]+$/i.test(from)) redirects.push({ source: '/' + esc(from) + '/', destination: d, statusCode: 301 });
  }
  // Удалённые карточки должны попасть на штатную 404 без Location.
  const removed = REMOVED.map(esc);
  for (const [pattern, to] of PATTERN_REDIRECTS) {
    const prefix = pattern.slice(1, pattern.indexOf(':rest'));
    const except = removed.filter(p => p.startsWith(prefix)).map(p => p.slice(prefix.length));
    const source = except.length ? pattern.replace(':rest(', `:rest((?!${except.join('|')}/?$)`) : pattern;
    redirects.push({ source, destination: to, statusCode: 301 });
  }
  // слэш в конце — последним правилом, а не настройкой trailingSlash в vercel.json: Vercel выполняет trailingSlash раньше
  // наших редиректов, и старый адрес Tilda получал два перехода (/checkup2 → /checkup2/ → /checkup/). Так — один.
  // Адреса с точкой (файлы) и служебные /api/ не трогаем.
  redirects.push({ source: `/:path((?!api/)(?!(?:${removed.join('|')})$)[^.]*[^/.])`, destination: '/:path/', statusCode: 301 });
  // www → без www (после привязки домена)
  // www → без www одним переходом; регулярное выражение вместо :path*, как уже работает на боевом сайте
  redirects.unshift({ source: '/(.*)', has: [{ type: 'host', value: 'www.internaclinic.kz' }], destination: 'https://internaclinic.kz/$1', statusCode: 301 });
  return redirects;
}
