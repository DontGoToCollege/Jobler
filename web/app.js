/// Jobler's state and actions: what each button does. Screens are drawn in views.js, prompts in prompts.js.
import * as P from './prompts.js';
import { guard, fit } from './check.js';
import { load, put, remove } from './store.js';
import { readFile, resumeDocx, letterDocx, plainText } from './files.js';
import { draw } from './views.js';

export const VERSION = '0.2.1';
const BOARDS = { Indeed: ['search_jobs', 'get_job_details'], ZipRecruiter: ['search_jobs'], Dice: ['search_jobs'] };
const $ = id => document.getElementById(id);
const newId = p => p + crypto.randomUUID().slice(0, 8);

export const S = {
  tab: 'you', jobId: '', saved: false, stuck: false, busy: '', typed: {}, asks: [], boardNotes: [], version: VERSION,
  profile: { name: '', contact: {}, roles: [], education: [], certs: [] },
  goals: { path: 'same', roles: '', why: '', strengths: '', avoid: '', salary: '', location: '', remote: 'any' },
  facts: [], jobs: [], drafts: [],
};
export const job = () => S.jobs.find(j => j.id === S.jobId);
export const draftOf = id => S.drafts.find(d => d.id === id);

const render = () => { draw(S); };
let toastTimer;
function toast(text, stay = false) {
  $('toast-text').textContent = text; $('toast').hidden = false; clearTimeout(toastTimer);
  if (!stay) toastTimer = setTimeout(() => { $('toast').hidden = true; }, 7000);
}

async function save(kind, value, id) {
  try { await put(kind, value, id); } catch { toast('That change could not be saved. Check your connection, then change it again.'); }
}
const saveFact = f => save('facts', f, f.id), saveJob = j => save('jobs', j, j.id), saveDraft = d => save('drafts', d, d.id);

// ---- Asking Claude

const SAY = {
  not_granted: 'Jobler needs your OK to use Claude. Reload the page to be asked again.',
  sampling_disabled: 'Claude is not available for this account.',
  rate_limited: 'You have reached a usage limit. Try again a little later.',
  session_expired: 'Your Claude sign-in has expired. Sign in again, then retry.',
  prompt_too_large: 'That is too much text for one go. Try a shorter posting or resume.',
  invalid_json: 'The answer came back garbled. Try again.',
  refused: 'Claude declined this one. Check what the posting or your notes say.',
};
let ctl = null;

async function ask(label, prompt, opts = {}, plain = false) {
  const sample = await window.claude?.use?.('sample');
  if (!sample) throw { say: 'Open Jobler in Claude while signed in to use this.' };
  busy(label);
  const o = { modelTier: 'complex', signal: ctl.signal, ...opts };
  if (!o.tools) o.cache = false;
  return plain ? (await sample(prompt, o)).text : sample.json(prompt, o);
}
function busy(label) { S.busy = label; $('busy-text').textContent = label; $('busy').hidden = !label; }

/// Runs one action at a time, and turns any failure into a sentence.
async function act(fn) {
  if (S.busy) return toast('One thing at a time: wait for this to finish, or press Stop.');
  ctl = new AbortController();
  busy('Working…'); $('toast').hidden = true;
  try { await fn(); } catch (e) {
    if (e?.code !== 'cancelled') {
      const say = e?.say || SAY[e?.code] || (e instanceof Error && !e.code ? e.message : 'That did not work. Try again.');
      console.error(e); toast(say, true);
      // The last failure is kept in the person's own storage, so Claude can look up what went wrong.
      save('lasterror', { say, during: S.busy, code: str(e?.code), detail: str(e?.message).slice(0, 500), version: VERSION, when: new Date().toISOString() });
    }
  } finally { busy(''); render(); }
}

const need = (ok, say) => { if (!ok) throw { say }; };
const list = x => Array.isArray(x) ? x : [];
const str = x => typeof x === 'string' ? x.trim() : '';
const link = x => /^https:\/\//.test(str(x)) ? str(x) : '';

// ---- You

async function importText(text) {
  need(text.trim().length > 80, 'There is not enough text there to read. If your PDF is a scan, paste the text instead.');
  const r = await ask('Reading your resume…', P.importResume(text.slice(0, 60000)), { modelTier: 'default' });
  const ids = {};
  const roles = list(r.roles).map(x => { const id = newId('r'); ids[x.id] = id; return { id, title: str(x.title), employer: str(x.employer), location: str(x.location), start: str(x.start), end: str(x.end) }; });
  const old = S.facts.filter(f => f.from === 'resume');
  // Answers and hand-added facts outlive a new resume: move them to the matching job.
  const before = S.profile.roles;
  const kept = S.facts.filter(f => f.from !== 'resume');
  for (const f of kept) {
    const was = before.find(x => x.id === f.roleId);
    f.roleId = roles.find(x => was && x.employer.toLowerCase() === was.employer.toLowerCase() && x.title.toLowerCase() === was.title.toLowerCase())?.id || '';
  }
  S.profile = { name: str(r.name), contact: Object.fromEntries(['email', 'phone', 'location', 'link'].map(k => [k, str(r.contact?.[k])])), roles,
    education: list(r.education).map(e => ({ school: str(e.school), credential: str(e.credential), dates: str(e.dates) })), certs: list(r.certs).map(str).filter(Boolean) };
  const fresh = list(r.facts).filter(f => str(f.text)).map(f => ({ id: newId('f'), roleId: ids[f.roleId] || '', text: str(f.text), part: ['led', 'did', 'helped'].includes(f.part) ? f.part : 'did', from: 'resume' }));
  S.facts = [...fresh, ...kept];
  delete S.typed.paste;
  await save('profile', S.profile);
  await Promise.all([...S.facts.map(saveFact), ...old.map(f => remove('facts', f.id).catch(() => {}))]);
}

function addFact(roleId, text, from, part = 'did', asked = '') {
  const f = { id: newId('f'), roleId, text, part, from, asked };
  S.facts.push(f); saveFact(f);
  return f;
}

/// Saves typed answers to a set of questions as facts. The question is kept apart: a number in it is not evidence.
function keepAnswers(questions, prefix) {
  let n = 0;
  questions.forEach((q, i) => {
    const a = str(S.typed[prefix + i]);
    if (!a) return;
    addFact(S.profile.roles.some(r => r.id === q.roleId) ? q.roleId : '', a, 'answer', S.typed[`${prefix}part${i}`] || 'did', str(q.ask));
    delete S.typed[prefix + i]; delete S.typed[`${prefix}part${i}`]; n++;
  });
  need(n, 'Answer at least one question first. Skip any that do not apply.');
}

// ---- Jobs

function addJob(j) {
  const same = S.jobs.find(x => (j.url && x.url === j.url) || (x.title === j.title && x.company === j.company && x.location === j.location));
  if (same) return null;
  const full = { id: newId('j'), status: 'new', found: Date.now(), ...j };
  S.jobs.unshift(full); saveJob(full);
  return full;
}

async function score(jobs) {
  need(S.facts.length, 'Add your resume first, so there is something to compare.');
  const r = await ask(`Comparing ${jobs.length === 1 ? 'this job' : `${jobs.length} jobs`} with your experience…`, P.scoreJobs(S.profile, S.facts, S.goals, jobs), { modelTier: 'default' });
  for (const s of list(r.scores)) {
    const j = jobs.find(x => x.id === s.id);
    if (!j) continue;
    j.score = { total: fit(s), blocker: str(s.blocker), why: str(s.why), strongest: str(s.strongest), gap: str(s.gap), short: !j.text };
    saveJob(j);
  }
}

function textOf(r) {
  const text = list(r.content).filter(c => c.type === 'text').map(c => c.text).join('\n') || JSON.stringify(r.payload ?? '');
  try { const inner = JSON.parse(text)?.result; if (typeof inner === 'string') return inner; } catch { /* plain text already */ }
  return text;
}

async function boardTool(mcp, board, tool, seen) {
  let info = null;
  try { info = await mcp.describeTool(board, tool); } catch { /* not allowed yet: the first call asks, then the schema is readable */ }
  const schema = info?.inputSchema, fits = schema?.type === 'object' && JSON.stringify(schema).length < 4000;
  return {
    name: `${board.toLowerCase()}_${tool}`,
    description: `${board}: ${str(info?.description).slice(0, 700) || (tool === 'search_jobs' ? 'searches job openings' : 'gets one job posting in full')}. Returns the board's own results.${fits ? '' : ' If the arguments are wrong, the error lists the right ones.'}`,
    inputSchema: fits ? schema : { type: 'object', additionalProperties: true },
    async execute(input, { signal }) {
      try {
        const out = textOf(await mcp.callTool(board, tool, input, { signal }));
        seen.push(out);
        return out.slice(0, 24000);
      } catch (e) {
        if (e.code !== 'tool_error' && e.code !== 'bad_request') { S.boardNotes.push(boardNote(board, e.code)); throw new Error(`${board} is not available. Carry on without it.`); }
        const d = await mcp.describeTool(board, tool).catch(() => null);
        throw new Error(`${str(e.message).slice(0, 500)} Arguments: ${JSON.stringify(d?.inputSchema ?? 'unknown').slice(0, 3000)}`);
      }
    },
  };
}
const boardNote = (b, code) => ({
  server_not_connected: `${b} isn't connected. Add it in Claude under Settings, Connectors.`,
  needs_reauth: `${b} needs you to sign in again, under Settings, Connectors.`,
  not_in_manifest: `${b} is switched off for Jobler.`, consent_required: `${b} is switched off for Jobler.`,
}[code] || `${b} didn't answer this time.`);

async function search() {
  need(str(S.goals.roles), 'Say what kind of role you want on the Goals tab first.');
  const mcp = await window.claude?.use?.('mcp');
  need(mcp, 'Job boards are only reachable when Jobler is open in Claude. You can still paste a posting.');
  S.boardNotes = [];
  const ready = [];
  const { servers } = await mcp.listTools();
  for (const b of Object.keys(BOARDS)) {
    const s = servers.find(x => x.server === b);
    if (!s) S.boardNotes.push(boardNote(b, 'server_not_connected'));
    else if (s.authStatus === 'needs_reauth') S.boardNotes.push(boardNote(b, 'needs_reauth'));
    else ready.push(b);
  }
  need(ready.length, 'No job boards are connected yet. In Claude, open Settings, then Connectors, and add Indeed, ZipRecruiter or Dice.');
  const seen = [], tools = await Promise.all(ready.map(b => boardTool(mcp, b, 'search_jobs', seen)));
  const r = await ask(`Searching ${ready.join(', ')}…`, P.searchJobs(S.goals), { modelTier: 'default', tools });
  const raw = seen.join('\n').replace(/\\\//g, '/').replace(/\\u0026|&amp;/g, '&').toLowerCase();
  // Only openings the boards really returned, and only links they gave.
  const found = list(r.jobs).filter(j => str(j.title) && raw.includes(str(j.title).replace(/&amp;/g, '&').toLowerCase()));
  const added = found.map(j => addJob({ title: str(j.title), company: str(j.company), location: str(j.location), salary: str(j.salary), posted: str(j.posted), summary: str(j.summary), board: ready.includes(j.board) ? j.board : '', boardId: str(j.boardId), url: raw.includes(str(j.url).toLowerCase()) ? link(j.url) : '', text: '' })).filter(Boolean);
  S.boardNotes = [...new Set(S.boardNotes)];
  render();
  await readPostings(mcp, added);
  if (added.length && S.facts.length) await score(added);
  toast(added.length ? `${added.length} new ${added.length === 1 ? 'job' : 'jobs'} added.` : 'Nothing new this time. Try broader role names on the Goals tab.');
}

/// Indeed's job ids only last for one search session, so a posting counts only if it names the same job and company.
const isFor = (text, j) => text.length > 300 && [j.title, j.company].every(x => text.toLowerCase().includes(x.toLowerCase()));

/// Opens each new Indeed job in full, four at a time, while its id still works. Any that fail keep their short listing.
async function readPostings(mcp, jobs) {
  const todo = jobs.filter(j => j.board === 'Indeed' && j.boardId);
  if (todo.length) busy(`Opening ${todo.length} ${todo.length === 1 ? 'posting' : 'postings'}…`);
  await Promise.all([1, 2, 3, 4].map(async () => {
    for (let j; (j = todo.shift());) {
      try {
        const text = textOf(await mcp.callTool('Indeed', 'get_job_details', { job_id: j.boardId }, { signal: ctl.signal }));
        if (isFor(text, j)) { j.text = text.slice(0, 20000); saveJob(j); }
      } catch (e) { if (e.code === 'cancelled') throw e; }
    }
  }));
}

async function fullPosting(j) {
  const mcp = await window.claude?.use?.('mcp');
  need(mcp && j.board === 'Indeed', 'Open the posting and paste its full text here.');
  const seen = [], tools = await Promise.all(BOARDS.Indeed.map(t => boardTool(mcp, 'Indeed', t, seen)));
  await ask('Getting the full posting…', P.findPosting(j), { modelTier: 'default', tools });
  const text = seen.filter(t => isFor(t, j)).sort((x, y) => y.length - x.length)[0];
  need(text, 'Indeed did not return this posting in full. It may have closed. Open it and paste the text instead.');
  j.text = text.slice(0, 20000); saveJob(j);
}

// ---- Tailor

async function plan(j) {
  need(S.facts.length, 'Add your resume on the You tab first.');
  need(str(j.text).length > 200, 'Add the full posting first. Tailoring needs all of it.');
  const p = await ask('Working out what they really want, and what you have…', P.matchJob(S.profile, S.facts, S.goals, j));
  const had = draftOf(j.id);
  const d = { ...(had || { id: j.id, voice: 'confident' }), plan: { hiringFor: str(p.hiringFor), angle: str(p.angle), leaveOut: str(p.leaveOut), terms: list(p.terms).map(str).filter(Boolean), questions: list(p.questions), needs: list(p.needs).map(n => ({ need: str(n.need), must: !!n.must, strength: ['direct', 'carries', 'gap'].includes(n.strength) ? n.strength : 'gap', bridge: str(n.bridge), factIds: list(n.factIds) })) } };
  if (had) Object.assign(had, d); else S.drafts.push(d);
  await saveDraft(draftOf(j.id));
}

async function write(j) {
  const d = draftOf(j.id);
  const r = await ask('Writing your resume and letter…', P.writeResume(S.profile, S.facts, S.goals, j, d.plan, d.voice));
  need(str(r.summary) && list(r.roles).length, 'The draft came back incomplete. Try again.');
  Object.assign(d, { headline: str(r.headline), summary: str(r.summary), letter: str(r.letter), review: null, written: Date.now(),
    stretches: Object.fromEntries(list(r.stretches).filter(s => str(s.stretch)).map(s => [str(s.where), str(s.stretch)])),
    skills: list(r.skills).map(s => ({ name: str(s.name), factIds: list(s.factIds) })).filter(s => s.name),
    roles: list(r.roles).map(x => ({ roleId: x.roleId, bullets: list(x.bullets).filter(b => str(b.text)).map(b => ({ text: str(b.text), factIds: list(b.factIds), move: str(b.move), stretch: str(b.stretch) })) })) });
  if (j.status === 'new') { j.status = 'drafting'; saveJob(j); }
  recheck(d, j); await saveDraft(d); render();
  await review(j);
}

async function review(j) {
  const d = draftOf(j.id);
  const r = await ask('Reading it back as a sceptical hiring manager…', P.reviewResume(S.profile, S.facts, S.goals, j, d.plan, d));
  d.review = { impression: str(r.impression), issues: list(r.issues).filter(i => at(d, i.where) && str(i.fix)).map(i => ({ where: i.where, kind: str(i.kind), problem: str(i.problem), fix: str(i.fix) })) };
  await saveDraft(d);
}

const recheck = (d, j) => { d.flags = guard(d, S.facts, S.profile, j); };

/// A place in a draft, by the names guard() and the review use.
function at(d, where) {
  if (['headline', 'summary', 'letter'].includes(where)) return { get: () => d[where], set: v => { d[where] = v; if (d.stretches) delete d.stretches[where]; } };
  const [kind, id, n] = String(where).split(':');
  const b = kind === 'role' && d.roles?.find(r => r.roleId === id)?.bullets[n];
  return b ? { get: () => b.text, set: v => { b.text = v; b.move = ''; b.stretch = ''; } } : null;
}

async function saveAs(filename, make) {
  const downloads = await window.claude?.use?.('downloads');
  need(downloads, 'Downloads work when Jobler is open in Claude. You can copy the text instead.');
  await downloads.save({ filename, data: await make() });
}
const fileName = (j, what) => `${S.profile.name || 'Resume'} - ${j.company || j.title} - ${what}`.replace(/[\\/:*?"<>|]+/g, '').slice(0, 120) + '.docx';

// ---- Buttons

const DO = {
  import: () => act(() => importText(S.typed.paste || '')),
  addrole: () => { S.profile.roles.unshift({ id: newId('r'), title: '', employer: '', location: '', start: '', end: '' }); save('profile', S.profile); render(); },
  delrole: id => { S.profile.roles = S.profile.roles.filter(r => r.id !== id); save('profile', S.profile); for (const f of S.facts.filter(x => x.roleId === id)) { f.roleId = ''; saveFact(f); } render(); },
  addedu: () => { S.profile.education.push({ school: '', credential: '', dates: '' }); save('profile', S.profile); render(); },
  deledu: i => { S.profile.education.splice(i, 1); save('profile', S.profile); render(); },
  addfact: id => { const t = str(S.typed['new' + id]); if (!t) return toast('Type what you did first.'); addFact(id, t, 'you'); delete S.typed['new' + id]; render(); },
  delfact: id => { S.facts = S.facts.filter(f => f.id !== id); remove('facts', id).catch(() => toast('That could not be removed. Try again.')); render(); },
  interview: () => act(async () => {
    need(S.facts.length, 'Add your resume or a few facts first.');
    const asked = S.facts.filter(f => f.from === 'answer').map(f => f.asked);
    S.asks = list((await ask('Looking for what your resume leaves out…', P.interview(S.profile, S.facts, S.goals, asked))).questions).filter(q => str(q.ask));
  }),
  keepasks: () => { try { keepAnswers(S.asks, 'ask'); S.asks = []; toast('Saved. These now feed every resume you make.'); } catch (e) { toast(e.say); } render(); },
  search: () => act(search),
  paste: () => act(async () => {
    const text = str(S.typed.posting);
    need(text.length > 200, 'Paste the whole posting, not only the title.');
    const r = await ask('Reading the posting…', P.readPosting(text.slice(0, 20000)), { modelTier: 'default' });
    const j = addJob({ title: str(r.title) || 'Untitled job', company: str(r.company), location: str(r.location), salary: str(r.salary), url: link(S.typed.postingurl) || (text.includes(str(r.url)) ? link(r.url) : ''), summary: '', board: '', text: text.slice(0, 20000) });
    need(j, 'That job is already on your list.');
    delete S.typed.posting; delete S.typed.postingurl;
    if (S.facts.length) await score([j]);
  }),
  score: id => act(() => score([S.jobs.find(j => j.id === id)])),
  pay: id => act(async () => {
    const j = S.jobs.find(x => x.id === id), sample = await window.claude?.use?.('sample');
    need((await sample?.limits?.().catch(() => null))?.webSearch, 'Pay lookups need web search, which is not available here.');
    const r = await ask('Looking up pay…', P.lookUpPay(j), { modelTier: 'default', webSearch: true });
    j.pay = { low: str(r.low), typical: str(r.typical), high: str(r.high), note: str(r.note), sources: list(r.sources).filter(s => link(s.url)).slice(0, 5).map(s => ({ title: str(s.title), url: link(s.url) })) };
    saveJob(j);
  }),
  deljob: id => { S.jobs = S.jobs.filter(j => j.id !== id); S.drafts = S.drafts.filter(d => d.id !== id); for (const k of ['jobs', 'drafts']) remove(k, id).catch(() => {}); render(); },
  open: id => { S.jobId = id; if (location.hash === '#tailor') render(); else location.hash = 'tailor'; },
  full: id => act(() => fullPosting(S.jobs.find(j => j.id === id))),
  usetext: id => { const j = S.jobs.find(x => x.id === id), t = str(S.typed['text' + id]); if (t.length < 200) return toast('Paste the whole posting.'); j.text = t.slice(0, 20000); delete S.typed['text' + id]; saveJob(j); render(); },
  plan: id => act(() => plan(S.jobs.find(j => j.id === id))),
  keepgaps: id => act(async () => { keepAnswers(draftOf(id).plan.questions, 'gap'); await plan(job()); }),
  write: id => act(() => write(S.jobs.find(j => j.id === id))),
  review: id => act(() => review(S.jobs.find(j => j.id === id))),
  fix: i => { const j = job(), d = draftOf(j.id), x = d.review.issues.splice(i, 1)[0]; at(d, x.where).set(x.fix); recheck(d, j); saveDraft(d); render(); },
  skip: i => { const d = draftOf(S.jobId); d.review.issues.splice(i, 1); saveDraft(d); render(); },
  delbullet: where => { const j = job(), d = draftOf(j.id), [, id, n] = where.split(':'); d.roles.find(r => r.roleId === id).bullets.splice(n, 1); d.review = null; recheck(d, j); saveDraft(d); render(); },
  delskill: i => { const j = job(), d = draftOf(j.id); d.skills.splice(i, 1); recheck(d, j); saveDraft(d); render(); },
  docx: () => act(() => { const j = job(); return saveAs(fileName(j, 'Resume'), () => resumeDocx(S.profile, draftOf(j.id))); }),
  letter: () => act(() => { const j = job(); return saveAs(fileName(j, 'Letter'), () => letterDocx(S.profile, draftOf(j.id), j)); }),
  copy: () => copy(plainText(S.profile, draftOf(S.jobId))),
  copyletter: () => copy(draftOf(S.jobId).letter),
  answer: id => act(async () => {
    const q = str(S.typed.question), j = job();
    need(q, 'Paste the question from the form first.');
    const text = await ask('Drafting an answer…', P.answerForm(S.profile, S.facts, S.goals, j, draftOf(id), q), {}, true);
    const d = draftOf(id); d.answers = [{ q, a: text }, ...(d.answers || [])]; delete S.typed.question; await saveDraft(d);
  }),
  copyanswer: i => copy(draftOf(S.jobId).answers[i].a),
  retry: () => start(),
};
const copy = t => navigator.clipboard.writeText(t).then(() => toast('Copied.'), () => toast('Copying was blocked. Select the text and copy it by hand.'));

document.addEventListener('click', e => {
  if (e.target.id === 'stop') return ctl?.abort();
  if (e.target.id === 'toast-close') { $('toast').hidden = true; return; }
  const b = e.target.closest('[data-do]');
  if (b) DO[b.dataset.do]?.(b.dataset.id);
});

/// Boxes that hold a draft until a button uses them.
document.addEventListener('input', e => { const k = e.target.dataset?.typed; if (k) S.typed[k] = e.target.value; });

/// Fields that save as soon as they change: data-save="kind:id:field".
document.addEventListener('change', async e => {
  const el = e.target;
  if (el.id === 'file' && el.files[0]) return act(async () => { busy('Opening your file…'); await importText(await readFile(el.files[0])); });
  if (!el.dataset.save) return;
  const [kind, id, field] = el.dataset.save.split(':'), v = el.value.trim();
  if (kind === 'goals') { S.goals[field] = v; save('goals', S.goals); if (field === 'path') render(); }
  else if (kind === 'fact') { const f = S.facts.find(x => x.id === id); f[field] = v; saveFact(f); }
  else if (kind === 'job') { const j = S.jobs.find(x => x.id === id); j[field] = v; if (field === 'status' && v === 'applied' && !j.applied) j.applied = Date.now(); saveJob(j); render(); }
  else if (kind === 'draft') { const d = draftOf(id); d[field] = v; saveDraft(d); }
  else {
    if (kind === 'role') S.profile.roles.find(r => r.id === id)[field] = v;
    else if (kind === 'edu') S.profile.education[id][field] = v;
    else if (kind === 'contact') S.profile.contact[field] = v;
    else if (field === 'certs') S.profile.certs = v.split('\n').map(str).filter(Boolean);
    else S.profile[field] = v;
    save('profile', S.profile);
  }
});

/// Edits on the resume page save while typing, and are checked against the facts on leaving the line.
let edited = false, editTimer;
document.addEventListener('input', e => {
  const where = e.target.dataset?.edit, d = where && draftOf(S.jobId);
  if (!d) return;
  at(d, where)?.set(e.target.innerText.trim());
  edited = true; clearTimeout(editTimer); editTimer = setTimeout(() => saveDraft(d), 800);
});
document.addEventListener('focusout', e => {
  if (!edited || !e.target.dataset?.edit) return;
  edited = false; clearTimeout(editTimer);
  const d = draftOf(S.jobId);
  recheck(d, job()); saveDraft(d);
  // Redrawing now would swallow the click if they left the text by pressing a button.
  if (!e.relatedTarget) setTimeout(render);
});

// ---- Start

const TABS = ['you', 'goals', 'jobs', 'tailor', 'applied'];
function route() {
  const t = location.hash.slice(1);
  S.tab = TABS.includes(t) ? t : S.tab;
  render(); scrollTo(0, 0);
}
addEventListener('hashchange', route);

async function start(kept = {}) {
  Object.assign(S.typed, kept.typed); S.jobId = kept.jobId || S.jobId; S.asks = kept.asks || S.asks;
  S.stuck = false;
  try {
    const got = await load();
    S.saved = got.saved;
    if (got.profile) S.profile = { ...S.profile, ...got.profile };
    if (got.goals) S.goals = { ...S.goals, ...got.goals };
    Object.assign(S, { facts: got.facts, jobs: got.jobs.sort((a, b) => b.found - a.found), drafts: got.drafts });
  } catch (e) { console.error(e); S.stuck = true; }
  route();
}
const hot = window.claude?.hot;
hot?.snapshot?.(() => ({ typed: S.typed, jobId: S.jobId, asks: S.asks }));
if (hot?.ready) hot.ready(start); else start(hot?.data ?? {});
