/// Keeps the person's own Word resume and puts new wording into its paragraphs, so fonts, spacing and bullets stay theirs.
import { script, dates, eduLine } from './files.js';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const ZIP = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js', VIEW = 'https://cdn.jsdelivr.net/npm/docx-preview@0.3.5/dist/docx-preview.min.js';
const LEAD = /^\s*(?:[•●▪◦‣⁃·*–-]|[\uF000-\uF0FF]|o(?=\t))\s+/;
const all = (el, name) => [...el.getElementsByTagNameNS(W, name)];

// ---- Plain logic

/// Word swaps in curly quotes, long dashes and special spaces. One character for one, so positions still line up.
const norm = s => String(s ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[‐‑–—]/g, '-').replace(/[\u00a0\u2007\u202f]/g, ' ').toLowerCase();
const bare = s => norm(s).replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '').replace(/\s+/g, ' ').trim();
export const same = (a, b) => bare(a) === bare(b) || (/^[\d\s()+.-]{7,}$/.test(norm(a)) && norm(a).replace(/\D/g, '') === norm(b).replace(/\D/g, ''));

/// Replaces words that may be split over several pieces of text. Gives back the new pieces and which one now holds the words, or null if they aren't there.
export function swap(pieces, from, to) {
  const at = from ? norm(pieces.join('')).indexOf(norm(from)) : -1;
  if (at < 0) return null;
  const end = at + from.length, out = [];
  let pos = 0, holder = -1;
  for (const [i, t] of pieces.entries()) {
    const a = Math.min(t.length, Math.max(0, at - pos)), b = Math.min(t.length, Math.max(0, end - pos));
    pos += t.length;
    if (b > a && holder < 0) { holder = i; out.push(t.slice(0, a) + to + t.slice(b)); } else out.push(t.slice(0, a) + t.slice(Math.max(a, b)));
  }
  return { pieces: out, holder };
}

/// Splits a list into n runs of nearly equal length.
export const chunk = (list, n) => Array.from({ length: n }, (_, i) => list.slice(Math.ceil(i * list.length / n), Math.ceil((i + 1) * list.length / n)));

/// Keeps only what really matches the file from Claude's reading of it. `texts` holds each paragraph's text.
export function checkMap(m, texts, profile) {
  const used = new Set(), str = x => typeof x === 'string' ? x.trim() : '', list = x => Array.isArray(x) ? x : [];
  const take = x => list(x).map(Number).filter(n => Number.isInteger(n) && texts[n]?.trim() && !used.has(n) && used.add(n)).sort((a, b) => a - b);
  const has = (ns, s) => str(s) && ns.some(n => norm(texts[n]).includes(norm(str(s)))) ? str(s) : '';
  const roles = [];
  for (const r of list(m.roles)) {
    if (!profile.roles.some(x => x.id === r.roleId) || roles.some(x => x.roleId === r.roleId)) continue;
    if (!has(list(r.head).map(Number).filter(n => texts[n]), r.title)) continue;
    const head = take(r.head), title = has(head, r.title);
    if (title) roles.push({ roleId: r.roleId, head, bullets: take(r.bullets), title, ...Object.fromEntries(['employer', 'location', 'dates', 'start', 'end'].map(k => [k, has(head, r[k])])) });
  }
  const [headline = -1] = take([m.headline]), summary = take(m.summary);
  const labels = new Map(list(m.skills).map(s => [Number(s?.n), str(s?.label)]));
  const skills = take([...labels.keys()]).map(n => ({ n, label: norm(texts[n]).trimStart().startsWith(norm(labels.get(n))) ? labels.get(n) : '' }));
  const education = take(m.education), certs = take(m.certs), headings = take(m.headings);
  const free = texts.map((_, n) => n).filter(n => !used.has(n));
  const absent = (k, most) => list(m.notShown?.[k]).map(Number).filter(i => i >= 0 && i < most);
  return { name: has(free, m.name), contact: Object.fromEntries(['email', 'phone', 'location', 'link'].map(k => [k, has(free, m.contact?.[k])])), headline, summary, roles, skills, education, certs, headings,
    had: { education: profile.education.filter((_, i) => !absent('education', 1e3).includes(i)).map(eduLine), certs: profile.certs.filter((_, i) => !absent('certs', 1e3).includes(i)) } };
}

/// What the file has room for, for whoever writes the words. Null means Jobler's own layout.
export const shapeOf = file => file && { headline: file.map.headline >= 0, summary: file.map.summary.length > 0, skills: file.map.skills.length > 0, groups: [...new Set(file.map.skills.map(s => s.label).filter(Boolean))], words: file.words };

/// Education or certificates that were in the file but have since been changed or removed on the You tab: only the person can fix those, in Word.
export const outdated = (file, p) => file ? [...file.map.had.education.filter(e => !p.education.some(x => eduLine(x) === e)), ...file.map.had.certs.filter(c => !p.certs.includes(c))] : [];

// ---- The Word file

const inside = (el, name) => { for (let p = el.parentNode; p; p = p.parentNode) if (p.localName === name) return p; return null; };
const mine = (p, name) => all(p, name).filter(x => inside(x, 'p') === p);
/// A paragraph's text, with its tabs and line breaks, and without any text box anchored in it.
const textOf = p => [...p.getElementsByTagNameNS(W, '*')].filter(x => inside(x, 'p') === p && inside(x, 'r')).map(x => ({ t: x.textContent, tab: '\t', br: '\n', cr: '\n', noBreakHyphen: '‑' }[x.localName] ?? '')).join('');

/// Opens a .docx: its paragraphs in reading order, page headers first and footers last.
export async function openDocx(bytes, base64 = false) {
  await script(ZIP);
  const zip = await window.JSZip.loadAsync(bytes, { base64 }).catch(() => { throw new Error('That Word file could not be opened. Save it again in Word as .docx and retry.'); });
  const names = Object.keys(zip.files), pick = kind => names.filter(n => new RegExp(`^word/${kind}\\d*\\.xml$`).test(n)).sort();
  if (!zip.file('word/document.xml')) throw new Error('That is not a Word (.docx) file. Save it as .docx in Word and retry.');
  const parts = new Map(), paras = [];
  for (const n of [...pick('header'), 'word/document.xml', ...pick('footer')]) {
    const xml = new DOMParser().parseFromString(await zip.file(n).async('string'), 'application/xml');
    if (xml.querySelector('parsererror')) throw new Error('That Word file could not be read. Save it again in Word and retry.');
    // Text boxes are stored twice, the second time for old programs. One copy, so old wording can't stay behind in the other.
    for (const f of [...xml.getElementsByTagNameNS('*', 'Fallback')]) if (all(f, 'p').length) f.remove();
    parts.set(n, xml);
    paras.push(...all(xml, 'p').map(el => ({ el, part: n })));
  }
  return { zip, parts, paras };
}
export const docxText = async bytes => (await openDocx(bytes)).paras.map(p => textOf(p.el)).join('\n');

/// Reads a file to keep: its bytes as text for storage, and its numbered lines for Claude.
export async function takeFile(file) {
  if (!/\.docx$/i.test(file.name)) throw new Error('Only a Word (.docx) file can lend its format. A PDF cannot be edited, so open it in Word and save it as .docx first.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  // shortcut: one storage record holds 256 KB, so a file over about 170 KB (usually a photo) is refused; split it over records if that ever comes up.
  if (bytes.length > 170000) throw new Error('That file is too big to keep, usually because of a picture in it. Take the picture out and try again.');
  const texts = (await openDocx(bytes)).paras.map(p => textOf(p.el));
  let data = '';
  for (let i = 0; i < bytes.length; i += 8192) data += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { name: file.name, data: btoa(data), texts, words: texts.join(' ').split(/\s+/).filter(Boolean).length };
}

/// The run properties (font, size, bold) of the longest stretch of text from `after` characters in.
function look(p, after = 0) {
  let best = null, most = -1, pos = 0;
  for (const r of mine(p, 'r')) {
    const t = mine(p, 't').filter(x => inside(x, 'r') === r).map(x => x.textContent).join(''), room = Math.min(t.length, pos + t.length - after);
    pos += t.length;
    if (t.trim() && room > most) { most = room; best = r; }
  }
  return (best && all(best, 'rPr')[0]) || null;
}
/// Rewrites a paragraph as the given pieces of {text, look}, keeping its paragraph settings.
function rewrite(p, pieces) {
  const doc = p.ownerDocument;
  for (const c of [...p.childNodes]) if (c.localName !== 'pPr') c.remove();
  for (const { text, look: style } of pieces) {
    if (!text) continue;
    const r = doc.createElementNS(W, 'w:r');
    if (style) r.append(style.cloneNode(true));
    text.split('\t').forEach((s, i) => {
      if (i) r.append(doc.createElementNS(W, 'w:tab'));
      if (s) { const t = doc.createElementNS(W, 'w:t'); t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve'); t.textContent = s; r.append(t); }
    });
    p.append(r);
  }
  return p;
}
const firstLook = p => { const r = mine(p, 't').map(t => inside(t, 'r'))[0]; return (r && all(r, 'rPr')[0]) || null; };
/// New words in a paragraph's main look. A bullet that was typed as a character stays.
function setText(p, text, style = look(p)) {
  const lead = textOf(p).match(LEAD)?.[0] || '';
  return rewrite(p, [{ text: lead, look: lead && firstLook(p) }, { text, look: style }]);
}
/// "Tools: Excel, SAP": keeps the label and its look, changes the rest.
function setLabelled(p, label, text, was = label) {
  const old = textOf(p), at = norm(old).indexOf(norm(was)), gap = old.slice(at + was.length).match(/^\s*[:|–-]?\s*/)[0] || ': ';
  return rewrite(p, [{ text: old.slice(0, at) + label + gap, look: firstLook(p) }, { text, look: look(p, at + was.length + gap.length) }]);
}
/// A table cell must keep one paragraph.
function drop(p) { if (p.parentNode?.localName === 'tc' && [...p.parentNode.children].filter(x => x.localName === 'p').length < 2) rewrite(p, []); else p.remove(); }

/// Puts any number of lines where some paragraphs were, and returns the new paragraphs. Each keeps the settings of the line in its place.
function refill(old, texts) {
  const longest = old.reduce((a, b) => textOf(b).length > textOf(a).length ? b : a), style = look(longest);
  const made = texts.map((t, i) => { const p = old[i === texts.length - 1 ? old.length - 1 : Math.min(i, old.length - 1)].cloneNode(true); setText(p, t, style); return p; });
  old[0].before(...made);
  // Blank lines left between the old ones go too.
  for (let n = old[0].nextSibling, end = old.at(-1); n && n !== end && old[0].parentNode === end.parentNode;) { const next = n.nextSibling; if (n.localName === 'p' && !textOf(n).trim() && !old.includes(n)) n.remove(); n = next; }
  old.forEach(drop);
  return made;
}
/// The same, for lines spread over table columns.
function place(old, texts) {
  const homes = [...new Set(old.map(p => p.parentNode))], share = chunk(texts, homes.length);
  return homes.flatMap((h, i) => refill(old.filter(p => p.parentNode === h), share[i]));
}

/// The person's own file with this draft's words in it. Titles, employers, dates and contact details follow their profile, never the draft.
export async function fillDocx(file, p, d) {
  const { zip, parts, paras } = await openDocx(file.data, true), m = file.map, el = n => paras[n].el;
  const rels = new Map();
  async function pointLink(part, t, to) {
    const h = inside(t, 'hyperlink'), id = h?.getAttributeNS(R, 'id'), path = part.replace('word/', 'word/_rels/') + '.rels';
    if (!id || !zip.file(path)) return;
    if (!rels.has(path)) rels.set(path, new DOMParser().parseFromString(await zip.file(path).async('string'), 'application/xml'));
    [...rels.get(path).getElementsByTagName('*')].find(x => x.getAttribute('Id') === id)?.setAttribute('Target', to.includes('@') ? `mailto:${to}` : /^https?:/.test(to) ? to : `https://${to}`);
  }
  const change = (els, from, to) => els.map(x => { const ts = mine(x, 't'), s = swap(ts.map(t => t.textContent), from, to); if (!s) return null; ts.forEach((t, i) => { t.textContent = s.pieces[i]; t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve'); }); return ts[s.holder]; });

  const labelled = new Set([...m.roles.flatMap(r => [...r.head, ...r.bullets]), ...m.summary, ...m.skills.map(s => s.n), ...m.education, ...m.certs, m.headline]);
  const free = paras.filter((_, n) => !labelled.has(n));
  for (const [k, now] of [['name', p.name], ...Object.entries(p.contact || {})]) {
    const was = k === 'name' ? m.name : m.contact[k];
    if (!was || !now || same(was, now)) continue;
    const hit = change(free.map(x => x.el), was, now);
    for (const [i, t] of hit.entries()) if (t) await pointLink(free[i].part, t, now);
  }

  const putRole = (head, said, r) => {
    for (const k of ['title', 'employer', 'location']) if (said[k] && !same(said[k], r[k])) {
      // With nothing to put there, the comma or bar beside it goes too.
      const was = r[k] ? [said[k]] : [...[', ', ' | ', ' – ', ' - '].map(s => s + said[k]), said[k]];
      was.some(w => change(head, w, r[k] || '').some(Boolean));
    }
    if (said.dates && !(same(said.start, r.start) && same(said.end, r.end))) change(head, said.dates, dates(r));
  };
  const bulletsOf = r => (d.roles?.find(x => x.roleId === r.id)?.bullets || []).map(b => b.text);
  const model = m.roles.find(r => r.bullets.length) || m.roles[0], modelHead = model.head.map(n => el(n).cloneNode(true)), modelLine = (model.bullets.length ? el(model.bullets[0]) : el(model.head.at(-1))).cloneNode(true);
  const modelEnd = el(model.bullets.at(-1) ?? model.head.at(-1)).nextSibling, spacer = modelEnd?.localName === 'p' && !textOf(modelEnd).trim() && modelEnd.cloneNode(true);
  const first = el(m.roles[0].head[0]), start = first.ownerDocument.createComment('');
  first.before(start);
  for (const said of m.roles) if (!p.roles.some(r => r.id === said.roleId)) [...said.head, ...said.bullets].forEach(n => drop(el(n)));
  let last = start;
  for (const r of p.roles) {
    const said = m.roles.find(x => x.roleId === r.id), lines = bulletsOf(r);
    let head;
    if (said) { head = said.head.map(el); putRole(head, said, r); }
    else {
      head = modelHead.map(x => x.cloneNode(true)); putRole(head, model, r);
      head = head.filter(x => /[\p{L}\p{N}]/u.test(textOf(x)));
      if (spacer && last !== start) { const gap = spacer.cloneNode(true); last.after(gap); last = gap; }
      last.after(...head);
    }
    last = head.at(-1);
    if (said?.bullets.length) last = place(said.bullets.map(el), lines).at(-1) || last;
    else if (lines.length) { const line = modelLine.cloneNode(true); last.after(line); last = refill([line], lines).at(-1); }
    if (!said && spacer && last.nextSibling && !(last.nextSibling.localName === 'p' && !textOf(last.nextSibling).trim())) last.after(spacer.cloneNode(true));
  }
  start.remove();
  let foot = last;

  if (m.headline >= 0 && d.headline) setText(el(m.headline), d.headline);
  if (m.summary.length && d.summary) refill(m.summary.map(el), [d.summary]);
  if (m.skills.length && d.skills?.length) {
    const groups = m.skills.filter(s => s.label), names = d.skills.map(s => s.name);
    if (groups.length) {
      const loose = d.skills.filter(s => !groups.some(g => same(g.label, s.group))).map(s => s.name), line = el(groups[0].n).cloneNode(true), mark = line.ownerDocument.createComment('');
      el(m.skills[0].n).before(mark);
      let end = mark;
      for (const g of m.skills) {
        const own = g.label ? d.skills.filter(s => same(s.group, g.label)).map(s => s.name) : [];
        if (own.length) end = setLabelled(el(g.n), g.label, own.join(', ')); else drop(el(g.n));
      }
      if (loose.length) { end.after(setLabelled(line, 'Skills', loose.join(', '), groups[0].label)); end = line; }
      foot = end;
      mark.remove();
    } else {
      const old = m.skills.map(s => el(s.n)), sep = old.map(x => textOf(x).match(/\s*[,|•·;]\s+|\t+/)?.[0]).find(Boolean);
      foot = place(old, sep ? chunk(names, Math.min(old.length, names.length)).map(c => c.join(sep)) : names).at(-1);
    }
  }

  const extra = (now, had, own, title) => {
    const add = now.filter(x => !had.includes(x));
    if (!add.length) return;
    if (own.length) { const at = el(own.at(-1)); at.after(...add.map(t => setText(at.cloneNode(true), t))); return; }
    const near = el(m.education.at(-1) ?? m.certs.at(-1) ?? m.skills.at(-1)?.n ?? m.roles.at(-1).head.at(-1));
    const top = m.headings.length ? el(m.headings.at(-1)).cloneNode(true) : near.cloneNode(true), loud = textOf(top) === textOf(top).toUpperCase();
    const body = near.isConnected ? near : foot;
    body.after(setText(top, loud ? title.toUpperCase() : title), ...add.map(t => setText(near.cloneNode(true), t)));
  };
  extra(p.education.map(eduLine), m.had.education, m.education, 'Education');
  extra(p.certs, m.had.certs, m.certs, 'Certificates');

  // "No border" on some text means nothing in Word, but the preview draws a box for it.
  for (const xml of parts.values()) for (const b of all(xml, 'bdr')) if (['none', 'nil'].includes(b.getAttributeNS(W, 'val'))) b.remove();
  for (const [n, xml] of [...parts, ...rels]) zip.file(n, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + new XMLSerializer().serializeToString(xml.documentElement));
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

/// Draws a Word file as pages.
let viewer = null;
export async function showDocx(blob, box) {
  await script(ZIP);
  // The viewer and the letter writer both call themselves window.docx.
  if (!viewer) { const other = window.docx; await script(VIEW); viewer = window.docx; window.docx = other; }
  await viewer.renderAsync(blob, box, box, { inWrapper: false, experimental: true, useBase64URL: true });
  // Its links lead nowhere and would reload the page.
  box.querySelectorAll('a').forEach(x => x.removeAttribute('href'));
}

/// Run by publish.ps1. The Word side needs a browser: check it with the local rig.
export function selftest() {
  const is = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, wanted ${JSON.stringify(b)}`); };
  is(swap(['IT Business ', 'Analyst', ' – Acme'], 'Business Analyst', 'Lead'), { pieces: ['IT Lead', '', ' – Acme'], holder: 0 }, 'words split over pieces');
  is(swap(['L’Oréal'], "L'Oréal", 'X').pieces, ['X'], 'curly quotes match');
  is(swap(['abc'], 'zz', 'x'), null, 'not there');
  is(swap(['a', 'bcd'], 'cd', 'x'), { pieces: ['a', 'bx'], holder: 1 }, 'second piece');
  is(chunk([1, 2, 3, 4, 5], 2), [[1, 2, 3], [4, 5]], 'chunks');
  is(chunk([1], 3), [[1], [], []], 'fewer than the columns');
  is([same('(570) 555-0100', '570-555-0100'), same('https://www.LinkedIn.com/in/A/', 'linkedin.com/in/a'), same('May 2020', 'May 2021')], [true, true, false], 'same details written differently');
  const p = { roles: [{ id: 'r1' }, { id: 'r2' }], education: [{ school: 'S' }], certs: ['A', 'B'] };
  const m = checkMap({ name: 'Sam', roles: [{ roleId: 'r1', head: [1], bullets: [2, 2, 99], title: 'Clerk', dates: 'never' }, { roleId: 'r2', head: [3], title: 'Not in the file' }, { roleId: 'zz', head: [3], title: 'Tools' }], skills: [{ n: 3, label: 'Tools' }], certs: [2], notShown: { certs: [1] } }, ['Sam', 'Clerk, Acme', 'Counted stock', 'Tools: Excel'], p);
  is([m.name, m.roles.length, m.roles[0].bullets, m.roles[0].dates, m.skills, m.certs, m.had.certs], ['Sam', 1, [2], '', [{ n: 3, label: 'Tools' }], [], ['A']], "only what's really in the file");
  return 'layout ok';
}
