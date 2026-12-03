// Хранилище админки: локально — файлы через dev-API (scripts/admin-dev-api.mjs), на сайте — GitHub API через /api/gh.
// Одна публикация = один коммит со всеми изменёнными файлами.

export const REPO = 'kabdyzhanzhaina-lang/interna-clinic';
export const BRANCH = 'main';

export const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

// токен от прежнего входа через GitHub больше не нужен — убираем из браузера
try { localStorage.removeItem('interna-admin-token'); } catch {}

export const utf8ToB64 = (s) => { const b = new TextEncoder().encode(s); let bin = ''; for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(bin); };

/* ── Локально ── */
const local = {
  async user() { return { name: 'Локальная копия', login: 'local', local: true }; },
  async read(path, ref) {
    const r = await fetch(`/__admin/file?path=${encodeURIComponent(path)}${ref ? `&ref=${ref}` : ''}`);
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('Не удалось прочитать ' + path);
    return (await r.json()).content;
  },
  async commit(files) {
    const r = await fetch('/__admin/commit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ files }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Не удалось сохранить');
    return r.json();
  },
  async history() { const r = await fetch('/__admin/history'); return r.ok ? (await r.json()).items : []; },
  async commitFiles(sha) { const r = await fetch(`/__admin/commit-files?sha=${sha}`); return r.json(); },
};

/* ── Сайт: GitHub через посредника /api/gh (служебный токен на сервере, вход — логин и пароль) ── */
const gh = async (path, opts = {}) => {
  const r = await fetch('/api/gh?p=' + encodeURIComponent(path), { ...opts, headers: { accept: 'application/vnd.github+json', ...(opts.body ? { 'content-type': 'application/json' } : {}), ...opts.headers } });
  if (r.status === 401) { location.reload(); throw new Error('Сессия закончилась — войдите снова'); }
  if (!r.ok) { const e = new Error((await r.json().catch(() => ({}))).message || `GitHub ${r.status}`); e.status = r.status; throw e; }
  return r;
};
const github = {
  async user() {
    const r = await fetch('/api/me');
    if (r.status === 401) return null;
    const u = await r.json().catch(() => ({}));
    if (!r.ok || !u.login) throw new Error(u.error || 'Вход пока не работает — напишите в студию');
    return { ...u, canWrite: true };
  },
  async read(path, ref = BRANCH) {
    try { return await (await gh(`/repos/${REPO}/contents/${path}?ref=${ref}`, { headers: { accept: 'application/vnd.github.raw+json' } })).text(); }
    catch (e) { if (e.status === 404) return null; throw e; }
  },
  async commit(files, message) {
    const ref = await (await gh(`/repos/${REPO}/git/ref/heads/${BRANCH}`)).json();
    const head = await (await gh(`/repos/${REPO}/git/commits/${ref.object.sha}`)).json();
    const tree = [];
    for (const f of files) {
      if (f.delete) { tree.push({ path: f.path, mode: '100644', type: 'blob', sha: null }); continue; } // sha: null — удалить файл
      const blob = await (await gh(`/repos/${REPO}/git/blobs`, { method: 'POST', body: JSON.stringify({ content: f.encoding === 'base64' ? f.content : utf8ToB64(f.content), encoding: 'base64' }) })).json();
      tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
    }
    const t = await (await gh(`/repos/${REPO}/git/trees`, { method: 'POST', body: JSON.stringify({ base_tree: head.tree.sha, tree }) })).json();
    const c = await (await gh(`/repos/${REPO}/git/commits`, { method: 'POST', body: JSON.stringify({ message, tree: t.sha, parents: [head.sha] }) })).json();
    await gh(`/repos/${REPO}/git/refs/heads/${BRANCH}`, { method: 'PATCH', body: JSON.stringify({ sha: c.sha }) });
    return { ok: true, sha: c.sha };
  },
  async history() {
    const list = await (await gh(`/repos/${REPO}/commits?sha=${BRANCH}&path=src/data&per_page=30`)).json();
    return list.map((c) => ({ sha: c.sha, author: c.commit.author.name, date: c.commit.author.date, message: c.commit.message.split('\n')[0] }));
  },
  async commitFiles(sha) {
    const c = await (await gh(`/repos/${REPO}/commits/${sha}`)).json();
    return { files: c.files.map((f) => f.filename).filter((p) => p.startsWith('src/data/') || p.startsWith('src/i18n/')), parent: c.parents[0]?.sha || null };
  },
};

export const api = isLocal ? local : github;

/** Вход по логину и паролю: сервер ставит cookie сессии (HttpOnly), в браузере ничего не храним. */
export async function login(loginName, password) {
  const r = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: loginName, password }) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Вход не удался');
}
export const logout = async () => { await fetch('/api/logout', { method: 'POST' }).catch(() => {}); location.reload(); };
