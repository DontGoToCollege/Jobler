/// Saves one person's data in the artifact's private per-person storage, which nobody else can read, the artifact's owner included.

const LISTS = ['facts', 'jobs', 'drafts'];
let db = null, base = '';
const queue = new Map();

const within = (promise, ms) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), ms))]);

/// Resolves {saved, profile, goals, facts, jobs, drafts}. Throws if storage exists but can't be read, so nothing gets overwritten.
export async function load() {
  const empty = { saved: false, profile: null, goals: null, facts: [], jobs: [], drafts: [] };
  const claude = window.claude;
  if (!claude?.use) return empty;
  const [store, user] = await Promise.all([claude.use('db'), claude.use('user')]);
  const id = store && user ? await user.id() : null;
  if (!id) return empty;
  const root = `data/users/${id}`;
  const [me, ...lists] = await within(Promise.all([
    store.collection(root).get(), ...LISTS.map(l => store.collection(`${root}/lists/${l}`).get()),
  ]), 20000);
  if ([me, ...lists].some(s => s.metadata?.fromCache && !s.docs.length)) throw new Error('offline');
  db = store; base = root;
  const out = { ...empty, saved: true };
  for (const d of me.docs) if (d.id === 'profile' || d.id === 'goals') out[d.id] = structuredClone(d.data());
  LISTS.forEach((l, i) => { out[l] = lists[i].docs.map(d => ({ ...structuredClone(d.data()), id: d.id })); });
  return out;
}

const pathOf = (kind, id) => id ? `${base}/lists/${kind}/${id}` : `${base}/${kind}`;

/// Writes to one document go one at a time, in order.
function run(path, job) {
  if (!db) return Promise.resolve();
  const next = (queue.get(path) || Promise.resolve()).catch(() => {}).then(job);
  queue.set(path, next);
  return next;
}

export const put = (kind, value, id) => {
  const copy = JSON.parse(JSON.stringify(value)), path = pathOf(kind, id);
  return run(path, () => db.doc(path).set(copy));
};
export const remove = (kind, id) => { const path = pathOf(kind, id); return run(path, () => db.doc(path).delete()); };
