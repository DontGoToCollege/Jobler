/// Saves one person's data in the artifact's private per-person storage, which nobody else can read, the artifact's owner included.
/// Jobler is often open twice (a chat pane and a tab), so it listens for changes and saves single fields, never a stale whole.

const LISTS = ['facts', 'jobs', 'drafts', 'files'];
let db = null, base = '', stops = [], unsaved = 0, news = null, latest = null, tell = () => {};
const queue = new Map();

/// Resolves {saved, profile, goals, pending, facts, jobs, drafts, files}, then calls onNews with the same shape whenever another copy changes something.
/// Throws if storage exists but can't be read, so nothing gets overwritten.
export async function load(onNews) {
  const empty = { saved: false, profile: null, goals: null, pending: null, facts: [], jobs: [], drafts: [], files: [] };
  const claude = window.claude;
  if (!claude?.use) return empty;
  const [store, user] = await Promise.all([claude.use('db'), claude.use('user')]);
  const id = store && user ? await user.id() : null;
  if (!id) return empty;
  const root = `data/users/${id}`, now = { ...empty, saved: true }, heard = new Set();
  stops.forEach(stop => stop()); stops = []; tell = onNews;
  await new Promise((ok, no) => {
    const timer = setTimeout(() => no(new Error('offline')), 20000);
    const hear = (path, name, take) => stops.push(store.collection(path).onSnapshot(snap => {
      // A copy kept from an earlier visit can be older than what was saved since.
      if (snap.metadata?.fromCache) return;
      take(snap.docs);
      if (heard.size <= LISTS.length) { heard.add(name); if (heard.size > LISTS.length) { clearTimeout(timer); ok(); } } else { news = now; pass(); }
    }, no));
    hear(root, 'me', docs => { for (const k of ['profile', 'goals', 'pending']) now[k] = structuredClone(docs.find(d => d.id === k)?.data() ?? null); });
    for (const l of LISTS) hear(`${root}/lists/${l}`, l, docs => { now[l] = docs.map(d => ({ ...structuredClone(d.data()), id: d.id })); });
  });
  db = store; base = root; latest = now;
  return structuredClone(now);
}

/// News waits until this page's own writes are in, or it would bring back what they replace.
function pass() { if (news && !unsaved) { const n = structuredClone(news); news = null; tell(n); } }

/// Tells the page about the latest state again, once its own writes are in.
export function refresh() { if (db) { news = latest; pass(); } }

const pathOf = (kind, id) => id ? `${base}/lists/${kind}/${id}` : `${base}/${kind}`;

/// Writes to one document go one at a time, in order.
function run(path, job) {
  if (!db) return Promise.resolve();
  unsaved++;
  const next = (queue.get(path) || Promise.resolve()).catch(() => {}).then(job).finally(() => { unsaved--; pass(); });
  queue.set(path, next);
  return next;
}
const copy = value => JSON.parse(JSON.stringify(value));

export const put = (kind, value, id) => { const v = copy(value), path = pathOf(kind, id); return run(path, () => db.doc(path).set(v)); };

/// Saves only the given fields. `whole` is what to write if there is nothing saved yet.
export const patch = (kind, fields, whole) => {
  const f = copy(fields), w = copy(whole), path = pathOf(kind);
  return run(path, () => db.doc(path).update(f).catch(e => { if (e?.code !== 'invalid_argument') throw e; return db.doc(path).set(w); }));
};
export const remove = (kind, id) => { const path = pathOf(kind, id); return run(path, () => db.doc(path).delete()); };
