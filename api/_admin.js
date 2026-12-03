// Общее для входа в админку по логину и паролю (файлы с «_» Vercel не превращает в маршруты).
// Переменные окружения Vercel:
//   ADMIN_USERS   — по строке на человека: логин:Имя:scrypt$соль$хеш (строку даёт `npm run admin:user`)
//   GITHUB_TOKEN  — служебный токен GitHub с правом Contents: Read and write только на этот репозиторий
//   ADMIN_SESSION_SECRET — необязательно; без него ключ сессий выводится из GITHUB_TOKEN
import { createHash, createHmac, scryptSync, timingSafeEqual } from 'node:crypto';

export const REPO = 'kabdyzhanzhaina-lang/interna-clinic';
export const BRANCH = 'main';
const COOKIE = 'ia_session';
const TTL = 12 * 3600; // сессия — 12 часов

export function users() {
  const map = new Map();
  for (const line of (process.env.ADMIN_USERS || '').split(/[\n;]+/)) {
    const [login, name, hash] = line.trim().split(':');
    if (login && hash) map.set(login.toLowerCase(), { login: login.toLowerCase(), name: name || login, hash });
  }
  return map;
}

// scrypt$соль(base64)$хеш(base64)
export function hashPassword(password, salt) {
  return `scrypt$${salt.toString('base64')}$${scryptSync(password, salt, 32).toString('base64')}`;
}
export function checkPassword(password, stored) {
  const [kind, salt, hash] = String(stored).split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64');
  const got = scryptSync(String(password), Buffer.from(salt, 'base64'), want.length);
  return timingSafeEqual(got, want);
}

const key = () => {
  const s = process.env.ADMIN_SESSION_SECRET || (process.env.GITHUB_TOKEN && createHash('sha256').update('interna-admin-session:' + process.env.GITHUB_TOKEN).digest('hex'));
  if (!s) throw new Error('Вход не настроен: нет GITHUB_TOKEN в настройках Vercel');
  return s;
};
const b64u = (s) => Buffer.from(s).toString('base64url');
const sign = (body) => createHmac('sha256', key()).update(body).digest('base64url');

export function sessionCookie(user) {
  const body = b64u(JSON.stringify({ l: user.login, e: Math.floor(Date.now() / 1000) + TTL }));
  return `${COOKIE}=${body}.${sign(body)}; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=${TTL}`;
}
export const clearCookie = () => `${COOKIE}=; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;

/** Пользователь из cookie или null. Удалённый из ADMIN_USERS теряет доступ сразу. */
export function sessionUser(req) {
  const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)\\.([\\w-]+)`));
  if (!m) return null;
  const want = Buffer.from(sign(m[1])), got = Buffer.from(m[2]);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  let d;
  try { d = JSON.parse(Buffer.from(m[1], 'base64url').toString()); } catch { return null; }
  if (!d.e || d.e < Date.now() / 1000) return null;
  return users().get(d.l) || null;
}

/** Запросы, меняющие данные, — только со страниц этого же сайта. */
export function sameOrigin(req) {
  const o = req.headers.origin;
  return !o || o === `https://${req.headers.host}`;
}
