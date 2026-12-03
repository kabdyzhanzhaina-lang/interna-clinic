// Строка пользователя для ADMIN_USERS (вход в админку): `npm run admin:user`.
// Пароль вводится скрыто и в строку попадает только его хеш (scrypt) — сам пароль нигде не сохраняется.
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { hashPassword } from '../api/_admin.js';

const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
const lines = rl[Symbol.asyncIterator]();
let muted = false;
rl._writeToOutput = (s) => { if (!muted) rl.output.write(s); }; // пароль не показываем на экране
const ask = async (q, hidden) => {
  process.stdout.write(q);
  muted = !!hidden;
  const { value = '' } = await lines.next();
  muted = false;
  if (hidden) process.stdout.write('\n');
  return value;
};

const login = (await ask('Логин (латиницей, без пробелов): ')).trim().toLowerCase();
if (!/^[a-z0-9._-]{2,32}$/.test(login)) { console.error('Логин: 2–32 символа, латиница, цифры, . _ -'); process.exit(1); }
const name = (await ask('Имя для истории правок (например, Айгерим): ')).trim().replace(/[:;\n]/g, ' ') || login;
const p1 = await ask('Пароль (не меньше 10 символов): ', true);
const p2 = await ask('Пароль ещё раз: ', true);
rl.close();
if (p1 !== p2) { console.error('Пароли не совпали'); process.exit(1); }
if (p1.length < 10) { console.error('Пароль короче 10 символов'); process.exit(1); }

console.log('\nДобавьте эту строку в ADMIN_USERS (Vercel → Settings → Environment Variables), по строке на человека:\n');
console.log(`${login}:${name}:${hashPassword(p1, randomBytes(16))}`);
console.log('\nПосле сохранения переменной — Redeploy. Чтобы закрыть доступ, удалите строку и сделайте Redeploy.');
