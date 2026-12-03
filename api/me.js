// Кто вошёл в админку (по cookie сессии).
import { sessionUser } from './_admin.js';

export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  let u;
  try { u = sessionUser(req); } catch (e) { return res.status(500).json({ error: e.message }); }
  if (!u) return res.status(401).json({ error: 'Нужно войти' });
  res.json({ login: u.login, name: u.name });
}
