/// The checks code can make on a draft without trusting Claude: numbers, evidence, ownership and credentials. Also the fit score.

const WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50 };
const TIMES = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, b: 1e9, billion: 1e9 };
const LEAD = /\b(led|leading|managed|managing|directed|headed|owned|oversaw|overseeing|supervised|supervising|ran)\b/i;
const CREDENTIAL = /\b(certified|certification|licen[sc]ed|bachelor'?s?|master'?s|mba|ph\.?d|degree)\b/gi;

export function numbers(text) {
  const t = String(text ?? '').toLowerCase(), out = new Set();
  for (const m of t.matchAll(/(\d[\d,]*(?:\.\d+)?)(?:\s*(k|m|b|thousand|million|billion)(?![a-z]))?/g))
    out.add(String(Number(m[1].replace(/,/g, '')) * (TIMES[m[2]] || 1)));
  for (const w of t.match(/[a-z]+/g) || []) if (Object.hasOwn(WORDS, w)) out.add(String(WORDS[w]));
  return out;
}

/// Problems in a draft, each tied to a place: "summary", "headline", "letter", "skill:N" or "role:ID:N".
export function guard(draft, facts, profile, job) {
  const byId = new Map(facts.map(f => [f.id, f])), out = [];
  const everything = JSON.stringify([facts.map(f => f.text), profile.roles, profile.education, profile.certs]);
  const known = everything.toLowerCase();
  const text = (where, value, source) => {
    const have = numbers(source);
    for (const n of numbers(value)) if (!have.has(n)) out.push({ where, problem: `The number ${Number(n).toLocaleString('en-US')} isn't in the facts behind this.` });
    for (const c of new Set((String(value ?? '').match(CREDENTIAL) || []).map(x => x.toLowerCase())))
      if (!known.includes(c)) out.push({ where, problem: `It mentions "${c}", which isn't in your details.` });
  };
  text('headline', draft.headline, everything);
  text('summary', draft.summary, everything);
  text('letter', draft.letter, everything + (job?.text || ''));
  for (const role of draft.roles || []) {
    const held = (profile.roles || []).find(r => r.id === role.roleId);
    (role.bullets || []).forEach((b, i) => {
      const where = `role:${role.roleId}:${i}`, cited = (b.factIds || []).map(id => byId.get(id)).filter(Boolean);
      if (!cited.length) out.push({ where, problem: 'Nothing in your facts backs this line.' });
      else if (LEAD.test(b.text) && cited.every(f => f.part === 'helped')) out.push({ where, problem: 'This says you led it. Your facts say you helped.' });
      if (cited.some(f => f.roleId && f.roleId !== role.roleId)) out.push({ where, problem: 'This uses a fact from a different job.' });
      if (cited.length) text(where, b.text, JSON.stringify([cited.map(f => f.text), held]));
    });
  }
  (draft.skills || []).forEach((s, i) => {
    if (!(s.factIds || []).some(id => byId.has(id))) out.push({ where: `skill:${i}`, problem: `Nothing in your facts backs "${s.name}".` });
  });
  return out;
}

export function resumeText(draft) {
  return [draft.headline, draft.summary, ...(draft.roles || []).flatMap(r => (r.bullets || []).map(b => b.text)), ...(draft.skills || []).map(s => s.name)].join('\n');
}

export function coverage(terms, draft) {
  const t = resumeText(draft).toLowerCase();
  const used = (terms || []).filter(x => t.includes(String(x).toLowerCase()));
  return { used, missing: (terms || []).filter(x => !used.includes(x)) };
}

/// Claude rates the parts; the total is always worked out the same way here. Parts the posting doesn't cover don't count.
const WEIGHT = { needs: 45, level: 15, goals: 20, pay: 10, place: 10 };
export function fit(s) {
  let got = 0, of = 0;
  for (const [k, w] of Object.entries(WEIGHT)) if (typeof s?.[k] === 'number') { got += w * Math.min(4, Math.max(0, s[k])) / 4; of += w; }
  if (!of) return null;
  const total = Math.round(100 * got / of);
  return s.blocker ? Math.min(total, 35) : total;
}

/// The kinds of job someone can ask for, as saved in goals.types. None ticked means any.
export const KINDS = { 'full-time': 'Full-time', 'part-time': 'Part-time', contract: 'Contract', temporary: 'Temporary', internship: 'Internship' };
/// True only when a posting says what kind it is and none of them is wanted: one that doesn't say is never ruled out.
export const wrongKind = (kinds, wanted) => !!wanted?.length && !!kinds?.length && !kinds.some(k => wanted.includes(k));

/// Run by publish.ps1.
export function selftest() {
  const is = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, wanted ${JSON.stringify(b)}`); };
  is([...numbers('$40k, 1,200 units, 3.5% and three people in 6 months')], ['40000', '1200', '3.5', '6', '3'], 'numbers');
  is([...numbers('40,000')], [...numbers('40K')], 'same number written two ways');
  const profile = { roles: [{ id: 'r1', title: 'Lead', employer: 'A', start: '2021', end: '' }, { id: 'r2' }], education: [], certs: [] };
  const facts = [{ id: 'f1', roleId: 'r1', text: 'Trained 6 new hires', part: 'did' }, { id: 'f2', roleId: 'r1', text: 'Helped with stock counts', part: 'helped' }];
  const say = (text, factIds, roleId = 'r1') => guard({ roles: [{ roleId, bullets: [{ text, factIds }] }] }, facts, profile).length;
  is(say('Onboarded and trained six new hires', ['f1']), 0, 'honest reframing passes');
  is(say('Onboarded 12 new hires', ['f1']), 1, 'invented number');
  is(say('Led stock counts', ['f2']), 1, 'helped became led');
  is(say('Improved accuracy', []), 1, 'no evidence');
  is(say('Improved accuracy', ['nope']), 1, 'made-up evidence');
  is(say('Trained new hires', ['f1'], 'r2'), 1, 'fact from another job');
  is(say('Certified trainer of new hires', ['f1']), 1, 'invented credential');
  is(coverage(['Inventory', 'SQL'], { summary: 'inventory control' }), { used: ['Inventory'], missing: ['SQL'] }, 'coverage');
  is(fit({ needs: 4, level: 4, goals: 4, pay: null, place: 4 }), 100, 'unknown pay is ignored');
  is(fit({ needs: 4, level: 4, goals: 4, pay: 4, place: 4, blocker: 'licence' }), 35, 'a blocker caps the score');
  is(fit({}), null, 'nothing to go on');
  is([wrongKind(['contract'], ['full-time']), wrongKind(['full-time', 'part-time'], ['full-time']), wrongKind([], ['full-time']), wrongKind(['contract'], []), wrongKind(['contract'], undefined)], [true, false, false, false, false], 'kind of job');
  return 'selftest ok';
}
