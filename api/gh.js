// Посредник админки к GitHub: /api/gh?p=/repos/…  Токен GitHub хранится только на сервере.
// Пропускает лишь то, что нужно админке, а ветку main двигает, только если новая публикация —
// один коммит поверх текущей версии и меняет файлы контента (src/data, src/i18n, public/images, vercel.json).
import { BRANCH, REPO, sameOrigin, sessionUser } from './_admin.js';

const R = `/repos/${REPO}`;
const SHA = '[0-9a-f]{40}';
const ALLOW = [
  ['GET', new RegExp(`^${R}/contents/[\\w./-]+$`)],
  ['GET', new RegExp(`^${R}/git/ref/heads/${BRANCH}$`)],
  ['GET', new RegExp(`^${R}/git/commits/${SHA}$`)],
  ['GET', new RegExp(`^${R}/commits$`)],
  ['GET', new RegExp(`^${R}/commits/${SHA}$`)],
  ['POST', new RegExp(`^${R}/git/blobs$`)],
  ['POST', new RegExp(`^${R}/git/trees$`)],
  ['POST', new RegExp(`^${R}/git/commits$`)],
  ['PATCH', new RegExp(`^${R}/git/refs/heads/${BRANCH}$`)],
];
const CONTENT = /^(src\/data\/[\w.-]+\.json|src\/i18n\/[\w.-]+\.json|public\/images\/[\w./-]+\.(webp|jpe?g|png|svg|gif)|vercel\.json)$/;

const gh = (path, opts = {}) => fetch('https://api.github.com' + path, {
  ...opts,
  headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'interna-admin', ...(opts.body ? { 'content-type': 'application/json' } : {}), ...opts.headers },
});
const fail = (res, code, error) => res.status(code).json({ message: error });

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  let user;
  try { user = sessionUser(req); } catch (e) { return fail(res, 500, e.message); }
  if (!user) return fail(res, 401, 'Нужно войти');
  if (req.method !== 'GET' && !sameOrigin(req)) return fail(res, 403, 'Запрос не с сайта');

  const u = new URL(String(req.query.p || ''), 'https://x');
  if (u.pathname.includes('..') || !ALLOW.some(([m, re]) => m === req.method && re.test(u.pathname))) return fail(res, 403, 'Это действие админке недоступно');
  let body = req.body && typeof req.body === 'object' ? { ...req.body } : undefined;

  if (u.pathname.endsWith('/git/trees')) {
    // всегда поверх текущей версии и только файлы контента
    if (!body?.base_tree || !Array.isArray(body.tree) || body.tree.some((t) => !CONTENT.test(String(t.path)) || t.type !== 'blob' || t.mode !== '100644')) return fail(res, 403, 'Админка меняет только файлы контента');
  }
  if (u.pathname.endsWith('/git/commits') && req.method === 'POST') {
    // автор коммита — тот, кто вошёл: так в истории видно, кто публиковал
    body = { message: String(body?.message || 'Админка'), tree: body?.tree, parents: body?.parents, author: { name: user.name, email: `${user.login}@admin.invalid` } };
  }
  if (req.method === 'PATCH') {
    const sha = String(body?.sha || '');
    if (!new RegExp(`^${SHA}$`).test(sha)) return fail(res, 400, 'Нет коммита');
    const cmp = await (await gh(`${R}/compare/${BRANCH}...${sha}`)).json();
    if (cmp.status !== 'ahead' || cmp.ahead_by !== 1 || cmp.behind_by !== 0) return fail(res, 409, 'Сайт успел измениться — обновите страницу и опубликуйте ещё раз');
    if (!(cmp.files || []).every((f) => CONTENT.test(f.filename) && (!f.previous_filename || CONTENT.test(f.previous_filename)))) return fail(res, 403, 'Админка меняет только файлы контента');
    body = { sha, force: false };
  }

  const accept = req.headers.accept === 'application/vnd.github.raw+json' ? { accept: 'application/vnd.github.raw+json' } : {};
  const r = await gh(u.pathname + u.search, { method: req.method, headers: accept, ...(body ? { body: JSON.stringify(body) } : {}) });
  // 401 от GitHub — проблема служебного токена, а не входа редактора
  res.status(r.status === 401 ? 502 : r.status);
  res.setHeader('content-type', r.headers.get('content-type') || 'application/json');
  res.send(Buffer.from(await r.arrayBuffer()));
}
