/// Jobler's state and actions: what each button does. Screens are drawn in views.js, prompts in prompts.js.
import * as P from './prompts.js';
import { guard, fit, KINDS, wrongKind } from './check.js';
import { load, put, patch, refresh, remove } from './store.js';
import { readFile, resumeDocx, letterDocx, plainText } from './files.js';
import { takeFile, checkMap, fillDocx, shapeOf, same } from './layout.js';
import { draw, todo } from './views.js';
import { BOARDS, open, readResults, readPosting } from './boards.js';

export const VERSION = '0.6.0';
const $ = id => document.getElementById(id);
const newId = p => p + crypto.randomUUID().slice(0, 8);

export const S = {
  tab: 'you', jobId: '', saved: false, stuck: false, busy: '', typed: {}, asks: [], boardNotes: [], differences: [], suggest: [], mic: 'off', version: VERSION,
  profile: { name: '', contact: {}, roles: [], education: [], certs: [], extra: '', apply: {} },
  goals: { path: 'same', roles: '', why: '', strengths: '', avoid: '', salary: '', location: '', remote: 'any', types: [] },
  facts: [], jobs: [], drafts: [], files: [],
};
export const job = () => S.jobs.find(j => j.id === S.jobId);
export const draftOf = id => S.drafts.find(d => d.id === id);
/// Their own Word resume, if they've given one: {name, data, words, map}.
const ownFile = () => S.files.find(f => f.id === 'resume');

let redraw = false;
/// Never redraws under someone typing on the resume page; it waits until they leave the line.
function render() { redraw = !!document.activeElement?.dataset?.edit; if (!redraw) draw(S); }
let toastTimer;
function toast(text, stay = false) {
  $('toast-text').textContent = text; $('toast').hidden = false; clearTimeout(toastTimer);
  if (!stay) toastTimer = setTimeout(() => { $('toast').hidden = true; }, 7000);
}

async function save(kind, value, id) {
  try { await put(kind, value, id); } catch { toast('That change could not be saved. Check your connection, then change it again.'); }
}
/// Questions and corrections still waiting for an answer: they cost usage to make, so they outlive the page.
const savePending = () => save('pending', { asks: S.asks, suggest: S.suggest, differences: S.differences });
/// Saves only the named parts of the profile or goals, so another open copy's changes to the rest survive.
async function saveParts(kind, ...parts) {
  try { await patch(kind, Object.fromEntries(parts.map(k => [k, S[kind][k]])), S[kind]); } catch { toast('That change could not be saved. Check your connection, then change it again.', true); }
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
  } finally { busy(''); render(); catchUp(); }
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
  const moved = id => { const was = before.find(x => x.id === id); return roles.find(x => was && x.employer.toLowerCase() === was.employer.toLowerCase() && x.title.toLowerCase() === was.title.toLowerCase())?.id || ''; };
  for (const f of kept) f.roleId = moved(f.roleId);
  const own = ownFile();
  if (own) { own.map.roles.forEach(r => { r.roleId = moved(r.roleId); }); await save('files', own, own.id); }
  S.profile = { extra: S.profile.extra || '', apply: S.profile.apply || {}, name: str(r.name), contact: Object.fromEntries(['email', 'phone', 'location', 'link'].map(k => [k, str(r.contact?.[k])])), roles,
    education: list(r.education).map(e => ({ school: str(e.school), credential: str(e.credential), dates: str(e.dates) })), certs: list(r.certs).map(str).filter(Boolean) };
  const fresh = list(r.facts).filter(f => str(f.text)).map(f => ({ id: newId('f'), roleId: ids[f.roleId] || '', text: str(f.text), part: ['led', 'did', 'helped'].includes(f.part) ? f.part : 'did', from: 'resume' }));
  S.facts = [...fresh, ...kept];
  delete S.typed.paste;
  await save('profile', S.profile);
  await Promise.all([...S.facts.map(saveFact), ...old.map(f => remove('facts', f.id).catch(() => {}))]);
}

/// Keeps their Word resume, so every resume Jobler writes comes out in its format. Changes nothing else: where its details differ, they choose.
async function useFormat(file) {
  need(S.profile.roles.length, 'Read your resume in first, so Jobler knows which jobs it is looking at.');
  const { texts, ...kept } = await takeFile(file);
  const map = checkMap(await ask('Learning the format of your resume…', P.mapLayout(S.profile, texts), { modelTier: 'default' }), texts, S.profile);
  need(map.roles.length, "None of your jobs could be found in that file. Check that the job titles on this page match the ones in it, then add it again.");
  const f = { id: 'resume', ...kept, map };
  await put('files', f, f.id);
  S.files = [f];
  const differ = (was, now) => was && !same(was, now);
  const fixes = [['name', '', map.name, S.profile.name], ...Object.entries(map.contact).map(([k, v]) => [k, '', v, S.profile.contact[k]]), ...map.roles.flatMap(r => ['title', 'employer', 'location', 'start', 'end'].map(k => [k, r.roleId, r[k], S.profile.roles.find(x => x.id === r.roleId)[k]]))];
  S.suggest = [...S.suggest.filter(x => x.kind !== 'detail'), ...fixes.filter(([, , was, now]) => differ(was, now)).map(([field, id, text]) => ({ kind: 'detail', field, id, text, why: 'This is how your Word file has it.' }))];
  savePending();
  const lost = S.profile.roles.length - map.roles.length;
  toast(`Your resumes now come out in the format of ${f.name}.${lost ? ` ${lost} of your jobs ${lost === 1 ? "isn't" : "aren't"} in that file, so ${lost === 1 ? 'it is' : 'they are'} added in the same style.` : ''}${S.suggest.some(x => x.kind === 'detail') ? ' Some of its details differ from yours: check them below.' : ''}`, true);
}
/// Where a suggested detail belongs: their name, a contact field, or a field of one job.
const detail = x => x.id ? S.profile.roles.find(r => r.id === x.id) : x.field === 'name' ? S.profile : S.profile.contact;

/// Reads anything else about them (what they typed or said, a LinkedIn PDF, a review) and adds only what's new.
/// Blank goals are filled in; changes to anything already there are only suggested.
async function workIn(text, from) {
  need(text.trim().length > 12, from === 'document' ? 'There is not enough text in that file. If it is a scan, paste the text into the box instead.' : 'Type or say something first.');
  const r = await ask('Sorting through what you told me…', P.readContext(S.profile, S.facts, S.goals, text.slice(0, 60000)));
  const ids = Object.fromEntries(S.profile.roles.map(x => [x.id, x.id]));
  const roles = list(r.roles).filter(x => str(x.title) || str(x.employer)).map(x => { const id = newId('r'); ids[x.id] = id; return { id, title: str(x.title), employer: str(x.employer), location: str(x.location), start: str(x.start), end: str(x.end) }; });
  const year = v => Number(String(v).match(/(19|20)\d\d/)?.[0]) || 9999;
  if (roles.length) S.profile.roles = [...S.profile.roles, ...roles].sort((a, b) => year(b.end) - year(a.end) || year(b.start) - year(a.start));
  const has = new Set(S.profile.certs.map(c => c.toLowerCase())), certs = list(r.certs).map(str).filter(c => c && !has.has(c.toLowerCase()));
  S.profile.certs.push(...certs);
  if (!S.profile.name) S.profile.name = str(r.name);
  for (const k of ['email', 'phone', 'location', 'link']) if (!S.profile.contact[k]) S.profile.contact[k] = str(r.contact?.[k]);
  const facts = list(r.facts).filter(f => str(f.text));
  for (const f of facts) addFact(ids[f.roleId] || '', str(f.text), from, ['led', 'did', 'helped'].includes(f.part) ? f.part : 'did');

  const filled = [], suggest = [], choices = { path: ['same', 'up', 'new'], remote: ['any', 'remote', 'hybrid', 'onsite'] };
  for (const k of Object.keys(S.goals).filter(x => x !== 'types')) {
    const v = str(String(r.goals?.[k] ?? ''));
    if (!v || v === S.goals[k] || (choices[k] && !choices[k].includes(v))) continue;
    if (S.goals[k] || choices[k]) suggest.push({ kind: 'goal', id: k, text: v, why: '' });
    else { S.goals[k] = v; filled.push(k); }
  }
  for (const u of list(r.updates)) if (str(u.text) && S.facts.some(f => f.id === u.factId && f.text !== str(u.text))) suggest.push({ kind: 'fact', id: u.factId, text: str(u.text), why: str(u.why) });
  S.suggest = [...S.suggest.filter(x => x.kind === 'detail'), ...suggest]; S.differences = list(r.differences).map(str).filter(Boolean);
  S.asks = list(r.questions).filter(q => str(q.ask));
  savePending();
  await saveParts('profile', 'roles', 'certs', 'name', 'contact');
  if (filled.length) await saveParts('goals', ...filled);
  const n = (c, one) => c ? [`${c} ${one}${c === 1 ? '' : 's'}`] : [], added = [...n(facts.length, 'fact'), ...n(roles.length, 'job'), ...n(certs.length, 'certificate'), ...n(filled.length, 'goal')];
  toast(`${added.length ? `Added ${added.join(', ')}.` : 'Nothing new to add.'}${suggest.length ? ' Some corrections need your OK.' : ''}${S.asks.length ? ' There are a few questions for you, too.' : ''}`, true);
}

// ---- Dictation: Claude holds the microphone and hands over only the words

let mic = null;
async function setUpMic() {
  mic = await window.claude?.use?.('dictation').catch(() => null);
  if (!mic) return;
  S.mic = 'idle';
  mic.onFinal(({ text }) => {
    const was = S.profile.extra || '', box = $('profile--extra');
    S.profile.extra = was ? was + (/^\s/.test(text) || /\s$/.test(was) ? '' : ' ') + text : text.trimStart();
    if (box) box.value = S.profile.extra;
    later('profile::extra', () => saveParts('profile', 'extra'));
  });
  mic.onPartial(({ text }) => { const el = $('hearing'); if (el) el.textContent = text; });
  mic.onState(({ state, reason }) => {
    S.mic = state === 'idle' && reason === 'unavailable' ? 'off' : state;
    if (state === 'idle' && ['rate_limited', 'upstream_error'].includes(reason)) toast('Dictation stopped. What you said so far is saved.');
    render();
  });
  render();
}
function dictate() {
  if (S.mic !== 'idle') return mic.stop().catch(() => {});
  // Must run straight from the click, with nothing awaited first.
  mic.start().catch(e => { if (e.code !== 'stopped' && e.code !== 'dismissed') toast(e.code === 'not_granted' ? 'The microphone is switched off for Jobler. You can turn it on in its Permissions menu in Claude, or type instead.' : 'Dictation did not start. You can type instead.', true); });
}

function addFact(roleId, text, from, part = 'did', asked = '') {
  const f = { id: newId('f'), roleId, text, part, from, asked };
  S.facts.push(f); saveFact(f);
  return f;
}

/// Saves typed answers to a set of questions as facts. The question is kept apart: a number in it is not evidence.
function keepAnswers(questions, prefix) {
  let n = 0;
  const gap = questions.findIndex((_, i) => /_{2,}/.test(S.typed[prefix + i] || ''));
  need(gap < 0, 'Fill in the ___ in your answers first, or take that part out.');
  questions.forEach((q, i) => {
    const a = str(S.typed[prefix + i]);
    if (!a) return;
    addFact(S.profile.roles.some(r => r.id === q.roleId) ? q.roleId : '', a, 'answer', S.typed[`${prefix}part${i}`] || 'did', str(q.ask));
    delete S.typed[prefix + i]; delete S.typed[`${prefix}part${i}`]; n++;
  });
  need(n, 'Answer at least one question first. Skip any that do not apply.');
}

// ---- Jobs

/// The same job turns up on several boards, with a new link each time and the place written differently.
const city = x => str(x).split(',')[0].toLowerCase(), alike = (a, b) => str(a).toLowerCase() === str(b).toLowerCase();
const sameJob = (a, b) => (a.url && a.url === b.url) || (alike(a.title, b.title) && alike(a.company, b.company) && (!city(a.location) || !city(b.location) || city(a.location) === city(b.location)));

function addJob(j) {
  const same = S.jobs.find(x => sameJob(x, j));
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
    const kinds = list(s.kinds).filter(k => KINDS[k]), wrong = wrongKind(kinds, S.goals.types);
    const blocker = [wrong && `${kinds.join(' or ')}, not a kind of job you ticked on Goals`, str(s.blocker)].filter(Boolean).join('; ');
    j.score = { total: fit({ ...s, blocker }), blocker, kinds, why: str(s.why), strongest: str(s.strongest), gap: str(s.gap), short: !j.text };
    saveJob(j);
  }
}

/// How each board did in this search. Connections are asked for one at a time, and a board only gets a note if it never answered.
let answered = new Set(), trouble = new Map();

/// `take` gets the raw result and returns what Claude should see of it.
async function boardTool(mcp, board, tool, take) {
  let info = null;
  try { info = await mcp.describeTool(board, tool); } catch { /* not allowed yet: the first call asks, then the schema is readable */ }
  const schema = info?.inputSchema, fits = schema?.type === 'object' && JSON.stringify(schema).length < 4000;
  return {
    name: `${board.toLowerCase()}_${tool}`,
    description: `${board}: ${str(info?.description).slice(0, 700) || (tool === 'search_jobs' ? 'searches job openings' : 'gets one job posting in full')}. Returns its results as a list.${fits ? '' : ' If the arguments are wrong, the error lists the right ones.'}`,
    inputSchema: fits ? schema : { type: 'object', additionalProperties: true },
    async execute(input, { signal }) {
      const call = () => mcp.callTool(board, tool, input, { signal });
      try {
        const result = await call().catch(async e => {
          if (!e.retryable) throw e;
          await new Promise(r => setTimeout(r, Math.min(e.retryAfterMs || 1500, 15000) + Math.random() * 500));
          return call();
        });
        answered.add(board);
        return take(result);
      } catch (e) {
        if (e.code !== 'tool_error' && e.code !== 'bad_request') { trouble.set(board, e.code); throw new Error(`${board} is not available. Carry on without it.`); }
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
  unreadable: `${b} answered in a way Jobler couldn't read. Tell Claude, so it can be fixed.`,
}[code] || `${b} couldn't be reached (${code || 'no reason given'}). If you haven't connected it, add it in Claude under Settings, Connectors.`);

async function search() {
  need(str(S.goals.roles), 'Say what kind of role you want on the Goals tab first.');
  const mcp = await window.claude?.use?.('mcp');
  need(mcp, 'Job boards are only reachable when Jobler is open in Claude. You can still paste a posting.');
  S.boardNotes = []; answered = new Set(); trouble = new Map();
  busy('Checking your job boards…');
  const allow = await window.claude.use('permissions').catch(() => null);
  for (const { server } of (await mcp.listTools()).servers) if (BOARDS[server]) await allow?.request?.([`mcp:${server}`])?.catch?.(() => {});
  const { servers } = await mcp.listTools(), ready = [];
  for (const b of Object.keys(BOARDS)) {
    const s = servers.find(x => x.server === b);
    if (!s?.tools?.length) trouble.set(b, 'server_not_connected');
    else if (s.authStatus === 'needs_reauth') trouble.set(b, 'needs_reauth');
    else ready.push(b);
  }
  S.boardNotes = [...trouble].map(([b, code]) => boardNote(b, code));
  need(ready.length, 'No job boards are connected yet. In Claude, open Settings, then Connectors, and add Indeed, ZipRecruiter or Dice.');
  // Claude sees numbered jobs without links, and answers with numbers.
  const found = new Map();
  const tools = await Promise.all(ready.map(b => boardTool(mcp, b, 'search_jobs', result => {
    const jobs = readResults(b, result);
    if (!jobs.length && String(open(result)).length > 400) trouble.set(b, 'unreadable');
    return jobs.map(j => { const n = found.size + 1; found.set(n, j); return { n, title: j.title, company: j.company, location: j.location, salary: j.salary, posted: j.posted, summary: j.summary.slice(0, 400) }; });
  })));
  const r = await ask(`Searching ${ready.join(', ')}…`, P.searchJobs(S.goals), { modelTier: 'default', tools });
  const added = [...new Set(list(r.picks).map(Number))].map(n => found.get(n)).filter(Boolean).map(j => addJob({ ...j, text: '' })).filter(Boolean);
  S.boardNotes = [...trouble].filter(([b, code]) => code === 'unreadable' || !answered.has(b)).map(([b, code]) => boardNote(b, code));
  render();
  await readPostings(mcp, added);
  if (added.length && S.facts.length) await score(added);
  // The full posting can show a kind the board's own filter missed.
  const wrong = added.filter(j => wrongKind(j.score?.kinds, S.goals.types)), kept = added.length - wrong.length;
  S.jobs = S.jobs.filter(j => !wrong.includes(j));
  for (const j of wrong) remove('jobs', j.id).catch(() => {});
  toast(added.length ? `${kept} new ${kept === 1 ? 'job' : 'jobs'} added.${wrong.length ? ` ${wrong.length} left out: not a kind of job you want.` : ''}` : 'Nothing new this time. Try broader role names on the Goals tab.');
}

/// Opens each new job in full, four at a time, straight away: Indeed's ids don't last. Any that fail keep their short listing.
const canOpen = j => BOARDS[j.board]?.includes('get_job_details') && j.boardId;
async function readPostings(mcp, jobs) {
  const todo = jobs.filter(canOpen);
  if (todo.length) busy(`Opening ${todo.length} ${todo.length === 1 ? 'posting' : 'postings'}…`);
  await Promise.all([1, 2, 3, 4].map(async () => {
    for (let j; (j = todo.shift());) {
      try {
        const text = readPosting(j, await mcp.callTool(j.board, 'get_job_details', { job_id: j.boardId }, { signal: ctl.signal }));
        if (text) { j.text = text.slice(0, 20000); saveJob(j); }
      } catch (e) { if (e.code === 'cancelled') throw e; }
    }
  }));
}

async function fullPosting(j) {
  const mcp = await window.claude?.use?.('mcp');
  need(mcp && canOpen(j), 'Open the posting and paste its full text here.');
  if (j.board === 'Dice') await readPostings(mcp, [j]);
  else {
    let text = '';
    const tools = await Promise.all(BOARDS.Indeed.map(t => boardTool(mcp, 'Indeed', t, result => { if (t === 'get_job_details') text ||= readPosting(j, result); return open(result).slice(0, 24000); })));
    await ask('Getting the full posting…', P.findPosting(j), { modelTier: 'default', tools });
    if (text) { j.text = text.slice(0, 20000); saveJob(j); }
  }
  need(j.text, `${j.board} did not return this posting in full. It may have closed. Open it and paste the text instead.`);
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
  const shape = shapeOf(ownFile()), group = g => shape?.groups.find(x => same(x, g)) || '';
  const r = await ask('Writing your resume…', P.writeResume(S.profile, S.facts, S.goals, j, d.plan, d.voice, shape));
  need(list(r.roles).some(x => list(x.bullets).length) && (str(r.summary) || (shape && !shape.summary)), 'The draft came back incomplete. Try again.');
  const letter = d.stretches?.letter;
  Object.assign(d, { headline: str(r.headline), summary: str(r.summary), review: null, written: Date.now(),
    stretches: { ...Object.fromEntries(list(r.stretches).filter(s => str(s.stretch)).map(s => [str(s.where), str(s.stretch)])), ...(letter && { letter }) },
    skills: list(r.skills).map(s => ({ name: str(s.name), factIds: list(s.factIds), ...(group(s.group) && { group: group(s.group) }) })).filter(s => s.name),
    roles: list(r.roles).map(x => ({ roleId: x.roleId, bullets: list(x.bullets).filter(b => str(b.text)).map(b => ({ text: str(b.text), factIds: list(b.factIds), move: str(b.move), stretch: str(b.stretch) })) })) });
  await written(j, d, 'resume');
}

/// The letter is written, redone and reviewed on its own: neither piece ever touches the other.
async function writeLetter(j) {
  const d = draftOf(j.id);
  const r = await ask('Writing your cover letter…', P.writeLetter(S.profile, S.facts, S.goals, j, d.plan, d.voice, d));
  need(str(r.letter), 'The letter came back empty. Try again.');
  Object.assign(d, { letter: str(r.letter), letterReview: null, stretches: { ...d.stretches, letter: str(r.stretch) } });
  // Reviews from before the two were separate can hold a fix for the old letter.
  if (d.review) d.review.issues = d.review.issues.filter(i => i.where !== 'letter');
  await written(j, d, 'letter');
}

async function written(j, d, part) {
  if (j.status === 'new') { j.status = 'drafting'; saveJob(j); }
  recheck(d, j); await saveDraft(d); render();
  await review(j, part);
}

const REVIEW = { resume: 'review', letter: 'letterReview' };
async function review(j, part) {
  const d = draftOf(j.id);
  const r = await ask('Reading it back as a sceptical hiring manager…', P.review(S.profile, S.facts, S.goals, j, d.plan, d, part, shapeOf(ownFile())));
  d[REVIEW[part]] = { impression: str(r.impression), issues: list(r.issues).filter(i => at(d, i.where) && (i.where === 'letter') === (part === 'letter') && str(i.fix)).map(i => ({ where: i.where, kind: str(i.kind), problem: str(i.problem), fix: str(i.fix) })) };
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
  need(S.profile.name, 'Add your name first: You tab, under Your details.');
  const downloads = await window.claude?.use?.('downloads');
  need(downloads, 'Downloads work when Jobler is open in Claude. You can copy the text instead.');
  await downloads.save({ filename, data: await make() });
}
/// In their own Word file if they've given one, otherwise in Jobler's layout.
export const makeResume = d => ownFile() ? fillDocx(ownFile(), S.profile, d) : resumeDocx(S.profile, d);
const fileName = (j, what) => `${S.profile.name || 'Resume'} - ${j.company || j.title} - ${what}`.replace(/[\\/:*?"<>|]+/g, '').slice(0, 120) + '.docx';

// ---- Buttons

const DO = {
  import: () => act(() => importText(S.typed.paste || '')),
  context: () => act(async () => { if (S.mic === 'listening') await mic.stop(); await workIn(S.profile.extra || '', 'context'); }),
  dictate,
  take: i => { const x = S.suggest.splice(i, 1)[0]; if (x.kind === 'goal') { S.goals[x.id] = x.text; saveParts('goals', x.id); } else if (x.kind === 'detail') { const o = detail(x); if (o) o[x.field] = x.text; saveParts('profile', x.id ? 'roles' : x.field === 'name' ? 'name' : 'contact'); } else { const f = S.facts.find(y => y.id === x.id); if (f) { f.text = x.text; saveFact(f); } } savePending(); render(); },
  leave: i => { S.suggest.splice(i, 1); savePending(); render(); },
  scoreall: () => act(async () => { const jobs = S.jobs.filter(todo); for (let i = 0; i < jobs.length; i += 12) await score(jobs.slice(i, i + 12)); }),
  copylink: id => copy(S.jobs.find(j => j.id === id).url),
  addrole: () => { S.profile.roles.unshift({ id: newId('r'), title: '', employer: '', location: '', start: '', end: '' }); saveParts('profile', 'roles'); render(); },
  delrole: id => { S.profile.roles = S.profile.roles.filter(r => r.id !== id); saveParts('profile', 'roles'); for (const f of S.facts.filter(x => x.roleId === id)) { f.roleId = ''; saveFact(f); } render(); },
  addedu: () => { S.profile.education.push({ school: '', credential: '', dates: '' }); saveParts('profile', 'education'); render(); },
  deledu: i => { S.profile.education.splice(i, 1); saveParts('profile', 'education'); render(); },
  addfact: id => { const t = str(S.typed['new' + id]); if (!t) return toast('Type what you did first.'); addFact(id, t, 'you'); delete S.typed['new' + id]; render(); },
  delfact: id => { S.facts = S.facts.filter(f => f.id !== id); remove('facts', id).catch(() => toast('That could not be removed. Try again.')); render(); },
  interview: () => act(async () => {
    need(S.facts.length, 'Add your resume or a few facts first.');
    const asked = S.facts.filter(f => f.from === 'answer').map(f => f.asked);
    S.asks = list((await ask('Looking for what your resume leaves out…', P.interview(S.profile, S.facts, S.goals, asked))).questions).filter(q => str(q.ask));
    savePending();
  }),
  useanswer: where => { const [prefix, i] = where.split(':'), q = (prefix === 'ask' ? S.asks : draftOf(S.jobId)?.plan.questions)?.[i]; if (!q) return; S.typed[prefix + i] = str(q.example); render(); $(prefix + i)?.focus(); },
  keepasks: () => { try { keepAnswers(S.asks, 'ask'); S.asks = []; savePending(); toast('Saved. These now feed every resume you make.'); } catch (e) { toast(e.say); } render(); },
  search: () => act(search),
  paste: () => act(async () => {
    const text = str(S.typed.posting);
    need(text.length > 200, 'Paste the whole posting, not only the title.');
    const r = await ask('Reading the posting…', P.readPosting(text.slice(0, 20000)), { modelTier: 'default' });
    const j = addJob({ title: str(r.title) || 'Untitled job', company: str(r.company), location: str(r.location), salary: str(r.salary), url: link(S.typed.postingurl) || (text.includes(str(r.url)) ? link(r.url) : ''), summary: '', board: '', text: text.slice(0, 20000) });
    need(j, 'You already have that job. If it is not on this list, look under Applications.');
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
  applied: id => { const j = S.jobs.find(x => x.id === id); j.status = 'applied'; j.applied ||= Date.now(); saveJob(j); toast('Moved to Applications.'); render(); },
  deljob: id => { S.jobs = S.jobs.filter(j => j.id !== id); S.drafts = S.drafts.filter(d => d.id !== id); for (const k of ['jobs', 'drafts']) remove(k, id).catch(() => {}); render(); },
  // With no id it goes back to the list.
  open: id => { S.jobId = id; if (location.hash === '#tailor') render(); else location.hash = 'tailor'; },
  full: id => act(() => fullPosting(S.jobs.find(j => j.id === id))),
  usetext: id => { const j = S.jobs.find(x => x.id === id), t = str(S.typed['text' + id]); if (t.length < 200) return toast('Paste the whole posting.'); j.text = t.slice(0, 20000); delete S.typed['text' + id]; saveJob(j); render(); },
  plan: id => act(() => plan(S.jobs.find(j => j.id === id))),
  keepgaps: id => act(async () => { keepAnswers(draftOf(id).plan.questions, 'gap'); await plan(job()); }),
  write: id => act(() => write(S.jobs.find(j => j.id === id))),
  writeletter: id => act(() => writeLetter(S.jobs.find(j => j.id === id))),
  review: part => act(() => review(job(), part)),
  fix: where => { const j = job(), d = draftOf(j.id), [part, i] = where.split(':'), x = d[REVIEW[part]].issues.splice(i, 1)[0]; at(d, x.where).set(x.fix); recheck(d, j); saveDraft(d); render(); },
  skip: where => { const d = draftOf(S.jobId), [part, i] = where.split(':'); d[REVIEW[part]].issues.splice(i, 1); saveDraft(d); render(); },
  view: v => { S.view = v; render(); },
  dropformat: () => { S.files = []; remove('files', 'resume').catch(() => toast('That could not be removed. Try again.')); render(); },
  delbullet: where => { const j = job(), d = draftOf(j.id), [, id, n] = where.split(':'); d.roles.find(r => r.roleId === id).bullets.splice(n, 1); d.review = null; recheck(d, j); saveDraft(d); render(); },
  delskill: i => { const j = job(), d = draftOf(j.id); d.skills.splice(i, 1); recheck(d, j); saveDraft(d); render(); },
  docx: () => act(() => { const j = job(); return saveAs(fileName(j, 'Resume'), () => makeResume(draftOf(j.id))); }),
  letter: () => act(() => { const j = job(); return saveAs(fileName(j, 'Letter'), () => letterDocx(S.profile, draftOf(j.id), j)); }),
  copy: () => copy(plainText(S.profile, draftOf(S.jobId))),
  handoff: () => { const j = job(); if (['new', 'drafting'].includes(j.status)) { j.status = 'ready'; saveJob(j); } copy(`Use Jobler to apply for this job: "${j.title}" at ${j.company || 'the employer'} (Jobler job ${j.id}).`); render(); },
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

/// Typing is saved after a short pause, not on leaving the box: an update to Jobler or a closed tab must never lose it.
const waiting = new Map();
function later(key, fn) { clearTimeout(waiting.get(key)?.timer); waiting.set(key, { fn, timer: setTimeout(() => flush(key), 600) }); }
function flush(key) {
  for (const [k, w] of [...waiting]) if (!key || k === key) { clearTimeout(w.timer); waiting.delete(k); w.fn(); }
  catchUp();
}
addEventListener('pagehide', () => flush());
document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });

/// Fields that save themselves: data-save="kind:id:field".
function keep(el, done) {
  const [kind, id, field] = el.dataset.save.split(':'), v = done ? el.value.trim() : el.value;
  let write;
  if (kind === 'goals') { S.goals[field] = el.type === 'checkbox' ? [...list(S.goals[field]).filter(x => x !== id), ...(el.checked ? [id] : [])] : v; write = () => saveParts('goals', field); }
  else if (kind === 'fact') { const f = S.facts.find(x => x.id === id); if (!f) return; f[field] = v; write = () => saveFact(f); }
  else if (kind === 'job') { const j = S.jobs.find(x => x.id === id); if (!j) return; j[field] = v; if (field === 'status' && v === 'applied' && !j.applied) j.applied = Date.now(); write = () => saveJob(j); }
  else if (kind === 'draft') { const d = draftOf(id); d[field] = v; write = () => saveDraft(d); }
  else {
    const part = { role: 'roles', edu: 'education', contact: 'contact', apply: 'apply' }[kind] || field;
    if (kind === 'role') { const r = S.profile.roles.find(x => x.id === id); if (!r) return; r[field] = v; }
    else if (kind === 'edu') { if (!S.profile.education[id]) return; S.profile.education[id][field] = v; }
    else if (kind === 'contact') S.profile.contact[field] = v;
    else if (kind === 'apply') S.profile.apply = { ...S.profile.apply, [field]: v };
    else S.profile[field] = field === 'certs' ? v.split('\n').map(str).filter(Boolean) : v;
    write = () => saveParts('profile', part);
  }
  later(el.dataset.save, write);
  if (done) flush(el.dataset.save);
}
document.addEventListener('input', e => { if (e.target.dataset?.save) keep(e.target, false); });
document.addEventListener('change', e => {
  const el = e.target, file = el.files?.[0], read = { file: importText, doc: t => workIn(t, 'document') }[el.id];
  if (el.id === 'format' && file) return act(() => useFormat(file));
  if (read && file) return act(async () => {
    busy('Opening your file…');
    await read(await readFile(file));
    // A Word resume brings its format along.
    if (el.id === 'file' && /\.docx$/i.test(file.name)) await useFormat(file);
  });
  if (!el.dataset.save) return;
  keep(el, true);
  if (/^goals::path$|:(status|applyUrl)$/.test(el.dataset.save)) render();
});

/// Edits on the resume page save the same way, and are checked against the facts on leaving the line.
let edited = false;
document.addEventListener('input', e => {
  const where = e.target.dataset?.edit, d = where && draftOf(S.jobId);
  if (!d) return;
  at(d, where)?.set(e.target.innerText.trim());
  edited = true; later('edit', () => saveDraft(d));
});
document.addEventListener('focusout', e => {
  if (!e.target.dataset?.edit || !(edited || redraw)) return;
  const d = draftOf(S.jobId);
  if (edited && d) { recheck(d, job()); later('edit', () => saveDraft(d)); }
  edited = false; flush('edit');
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

function adopt(got) {
  if (got.profile) S.profile = { ...S.profile, ...got.profile };
  if (got.goals) S.goals = { ...S.goals, ...got.goals };
  if (got.pending) for (const k of ['asks', 'suggest', 'differences']) S[k] = list(got.pending[k]);
  Object.assign(S, { facts: got.facts, jobs: got.jobs.sort((a, b) => b.found - a.found), drafts: got.drafts, files: got.files });
}
const flat = v => JSON.stringify(v, (_, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a < b ? -1 : 1)) : x);
const byId = l => [...l].sort((a, b) => a.id < b.id ? -1 : 1);
const all = x => flat([x.profile, x.goals, x.asks, x.suggest, x.differences, byId(x.facts), byId(x.jobs), byId(x.drafts), x.files]);

/// Something changed in storage: another open copy of Jobler, or this one's own save coming back.
let missed = false;
function onNews(got) {
  if (S.busy || waiting.size || edited) { missed = true; return; }
  const before = all(S);
  adopt(got);
  if (all(S) !== before) render();
}
function catchUp() { if (missed && !S.busy && !waiting.size) { missed = false; refresh(); } }

async function start(kept = {}) {
  Object.assign(S.typed, kept.typed); S.jobId = kept.jobId || S.jobId; S.asks = kept.asks || S.asks; S.suggest = kept.suggest || S.suggest; S.differences = kept.differences || S.differences;
  S.stuck = false;
  try { const got = await load(onNews); S.saved = got.saved; adopt(got); } catch (e) { console.error(e); S.stuck = true; }
  route();
}
const hot = window.claude?.hot;
hot?.snapshot?.(() => { flush(); return { typed: S.typed, jobId: S.jobId, asks: S.asks, suggest: S.suggest, differences: S.differences }; });
setUpMic();
if (hot?.ready) hot.ready(start); else start(hot?.data ?? {});
