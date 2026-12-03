// Вход в админку: POST { login, password } → cookie сессии.
import { checkPassword, sameOrigin, sessionCookie, users } from './_admin.js';

// неудачные попытки: не больше 5 за 15 минут на логин и адрес (в пределах одного экземпляра функции)
const fails = new Map();
const WINDOW = 15 * 60 * 1000, LIMIT = 5;

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Метод не поддерживается' });
  if (!sameOrigin(req)) return res.status(403).json({ error: 'Запрос не с сайта' });
  const login = String(req.body?.login || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const k = login + '|' + ip, now = Date.now();
  const f = (fails.get(k) || []).filter((t) => now - t < WINDOW);
  if (f.length >= LIMIT) return res.status(429).json({ error: 'Слишком много попыток. Подождите 15 минут' });

  const all = users();
  if (!all.size) return res.status(500).json({ error: 'Вход не настроен: в Vercel нет ADMIN_USERS' });
  const u = all.get(login);
  // хеш считаем всегда, чтобы по времени ответа нельзя было угадать существующий логин
  const ok = checkPassword(password, u ? u.hash : 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=') && !!u;
  if (!ok) {
    fails.set(k, [...f, now]);
    await new Promise((r) => setTimeout(r, 600));
    return res.status(401).json({ error: 'Неверный логин или пароль' });
  }
  fails.delete(k);
  try { res.setHeader('Set-Cookie', sessionCookie(u)); } catch (e) { return res.status(500).json({ error: e.message }); }
  res.json({ login: u.login, name: u.name });
}
