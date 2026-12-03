// Выход из админки: стираем cookie сессии.
import { clearCookie } from './_admin.js';

export default function handler(req, res) {
  res.setHeader('Set-Cookie', clearCookie());
  res.json({ ok: true });
}
