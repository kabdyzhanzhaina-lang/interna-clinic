// Связи между услугами, врачами и статьями (ТЗ SEO, декабрь 2026): таблицы — в src/data/links.json
import links from '../data/links.json';
import services from '../data/services.json';
import extra from '../data/services_extra.json';
import kids from '../data/kids.json';
import doctorsFile from '../data/doctors.json';
import { uslugiPrices } from './uslugi-prices.js';

const ofSvc = (href, s) => ({ href, t: href === '/service/fgds' ? 'ФГДС (ЭГДС)' : s.t, icon: s.icon, cat: s.cat, short: s.short, price: /^от/i.test(s.price) ? s.price : `от ${s.price}` });
// цена карточки — как в каталоге «Услуги»; у процедурного кабинета одной цены нет
const ofExtra = (href, s, slug) => ({ href, t: s.t, icon: s.icon, cat: s.cat, short: s.short, price: slug === 'proccab' ? '' : (uslugiPrices(slug)[0] || [])[2] || '' });

/** Адрес из links.json → данные карточки; неизвестный адрес останавливает сборку, чтобы не выложить битую ссылку */
export function resolve(href) {
  const [, sec, slug] = href.split('/');
  if (sec === 'service' && services[slug]) return ofSvc(href, services[slug]);
  if (sec === 'uslugi' && extra[slug]) return ofExtra(href, extra[slug], slug);
  if (sec === 'kids') { const k = kids.services.find((x) => x.id === slug); if (k) return { href, t: k.t, icon: 'child_care', cat: 'Interna KIDS' }; }
  if (sec === 'doctor') { const d = doctorsFile.items.find((x) => x.id === slug && !x.hidden); if (d) return { href, t: d.n, icon: 'stethoscope', cat: d.r }; }
  if (href === '/checkup') return { href, t: 'Программы check-up Interna Clinic', icon: 'checklist', cat: '' };
  throw new Error(`links.json: нет страницы ${href}`);
}
export const relatedOf = (slug) => (links.related[slug] || []).map(resolve);
export const doctorServices = (id) => (links.doctors[id] || []).map(resolve);
export const articleLinks = (id) => (links.articles[id] || []).map(resolve);
