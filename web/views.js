/// Draws each tab from the state in app.js. Every value goes through esc(): postings and Claude's answers are text, never markup.
import { coverage, KINDS } from './check.js';
import { contactLine, dates, eduLine, shownRoles } from './files.js';
import { shapeOf, outdated, showDocx } from './layout.js';
import { makeResume } from './app.js';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const opt = (value, now, label) => `<option value="${value}"${value === now ? ' selected' : ''}>${label}</option>`;
const field = (label, save, value, more = '') => `<label>${label}<input data-save="${save}" id="${save.replaceAll(':', '-')}" value="${esc(value)}" ${more}></label>`;
const btn = (label, act, id = '', cls = '') => `<button type="button" class="${cls}" data-do="${act}" data-id="${esc(id)}">${label}</button>`;
// Plain links only: Claude's frame opens them itself, and blocks ones that ask for a new tab.
const out = (url, label, id) => url ? `<a class="btn" href="${esc(url)}">${label}</a>${btn('Copy link', 'copylink', id, 'link')}` : '';
const partPick = (attr, now) => `<select ${attr} aria-label="Your part in it">${opt('did', now, 'I did this')}${opt('led', now, 'I led this')}${opt('helped', now, 'I helped')}</select>`;

const STATUS = { new: 'Not started', drafting: 'Drafting', ready: 'Ready to send', applied: 'Applied', heard: 'Heard back', offer: 'Offer', no: 'Turned down', closed: 'Closed' };

/// Jobs still to act on. Once applied for or closed, a job is only on the Applications tab.
export const todo = j => ['new', 'drafting', 'ready'].includes(j.status);

const questions = (S, qs, prefix) => qs.map((q, i) => `<div class="need"><label for="${prefix}${i}">${esc(q.ask)}</label>
  <small>${esc(q.why)}</small>
  <textarea class="short" id="${prefix}${i}" data-typed="${prefix}${i}" placeholder="Your answer">${esc(S.typed[prefix + i])}</textarea>
  ${q.example && !S.typed[prefix + i] ? `<blockquote>${esc(q.example)}</blockquote><div class="row">${btn('Use this answer', 'useanswer', `${prefix}:${i}`)}<small>Only if it's true. You can edit it after.</small></div>` : ''}
  <div class="row">${partPick(`data-typed="${prefix}part${i}" id="${prefix}part${i}"`, S.typed[`${prefix}part${i}`] || 'did')}</div></div>`).join('');

const factRow = f => `${f.asked ? `<small>${esc(f.asked)}</small>` : ''}<div class="fact"><textarea class="short" aria-label="What you did" id="fact-${f.id}" data-save="fact:${f.id}:text">${esc(f.text)}</textarea>
  ${partPick(`data-save="fact:${f.id}:part" id="part-${f.id}"`, f.part)}${btn('Remove', 'delfact', f.id, 'link')}</div>`;
const newFact = (S, id) => `<div class="fact"><textarea class="short" aria-label="Add something you did" id="new-${id || 'none'}" data-typed="new${id}" placeholder="Add something you did, in your own words">${esc(S.typed['new' + id])}</textarea>${btn('Add', 'addfact', id)}</div>`;

const GOAL = { path: 'The move', roles: 'Roles', why: 'Why this move', strengths: 'What employers should notice', avoid: 'Play down', salary: 'Lowest salary', location: 'Where', remote: 'Remote work' };
const PLAIN = { same: 'The same kind of work', up: 'A step up', new: 'A different field', any: 'Open to anything', remote: 'Remote only', hybrid: 'Hybrid or remote', onsite: 'On site' };

const DETAIL = { name: 'Your name', email: 'Email', phone: 'Phone', link: 'Link', title: 'Job title', employer: 'Employer', location: 'Place', start: 'Start date', end: 'End date' };

function context(S) {
  const on = S.mic === 'listening', now = x => x.kind === 'goal' ? S.goals[x.id] : x.kind === 'detail' ? (x.id ? S.profile.roles.find(r => r.id === x.id) : { ...S.profile.contact, name: S.profile.name })?.[x.field] : S.facts.find(f => f.id === x.id)?.text, plain = (x, v) => x.kind === 'goal' && ['path', 'remote'].includes(x.id) ? PLAIN[v] : v;
  return `<section class="panel"><h3>Extra context</h3>
    <p>Tell Jobler anything about you, your job or where you're heading. Ramble if you like: it sorts what you say into facts and goals, suggests corrections, and asks about gaps.</p>
    <label>In your own words<textarea id="profile--extra" data-save="profile::extra" placeholder="What does a normal week look like? What do people come to you for? What would you do more of if you could?">${esc(S.profile.extra)}</textarea></label>
    <p id="hearing" class="small" aria-live="polite"></p>
    <div class="row">${btn('Work it in', 'context', '', 'main')}${S.mic === 'off' ? '<small>To speak instead of type, open Jobler in the main window of the Claude desktop app, or in Chrome.</small>' : btn(on ? 'Stop dictating' : S.mic === 'idle' ? 'Dictate' : 'One moment…', 'dictate')}</div>
    <label>Or add a file about you<input type="file" id="doc" accept=".pdf,.docx,.txt,.md"></label>
    <details><summary>Adding your LinkedIn</summary><p>Jobler can't open LinkedIn itself, because LinkedIn bans that. On your own profile there, choose <b>More</b> or <b>Resources</b>, then <b>Save to PDF</b>, and add that file here.</p></details>
    ${S.suggest.length ? `<h3>Corrections for you to check</h3>${S.suggest.map((x, i) => `<div class="issue"><p><b>${x.kind === 'goal' ? `Goal, ${GOAL[x.id].toLowerCase()}` : x.kind === 'detail' ? DETAIL[x.field] : 'Fact'}:</b> ${esc(plain(x, now(x)))}</p><blockquote>${esc(plain(x, x.text))}</blockquote>${x.why ? `<small>${esc(x.why)}</small>` : ''}<div class="row">${btn('Use this', 'take', i)}${btn('Keep mine', 'leave', i, 'link')}</div></div>`).join('')}` : ''}
    ${S.differences.length ? `<p class="warn">These don't match what you have. Fix whichever is wrong:</p><ul>${S.differences.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</section>`;
}

function you(S) {
  const p = S.profile, has = p.roles.length || S.facts.length;
  const bring = `<label>Your resume, as a PDF, Word or text file<input type="file" id="file" accept=".pdf,.docx,.txt,.md"></label>
    <label>Or paste it<textarea id="paste" data-typed="paste" placeholder="Paste your resume, or just describe your jobs">${esc(S.typed.paste)}</textarea></label>
    <div>${btn('Read my resume', 'import', '', 'main')}</div>`;
  if (!has) return `<div class="intro"><h2>Start with the resume you have</h2><p>Jobler splits it into facts about what you've done. Every resume it writes for you is built from those facts, so nothing gets made up.</p></div>
    <section class="panel">${bring}</section>${context(S)}<div>${btn('Start without a resume', 'addrole', '', 'link')}</div>`;
  const loose = S.facts.filter(f => !p.roles.some(r => r.id === f.roleId));
  return `<div class="intro"><h2>What you've done</h2><p>Fix anything that's wrong and add what's missing. Plain words are fine: the polishing happens when you tailor.</p></div>
  <section class="panel"><h3>${S.asks.length ? 'A few questions for you' : 'What did your resume leave out?'}</h3>
    ${S.asks.length ? `${questions(S, S.asks, 'ask')}<div class="row">${btn('Save my answers', 'keepasks', '', 'main')}<small>Skip any that don't apply.</small></div>`
    : `<p>Most people forget their best material. Answer a few questions about your jobs, and each answer strengthens every resume after it.</p><div>${btn('Ask me questions', 'interview', '', 'main')}</div>`}</section>
  ${format(S)}
  ${context(S)}
  <section class="col">${p.roles.map(r => `<div class="panel"><h3>${esc(r.title || 'New job')}${r.employer ? `, ${esc(r.employer)}` : ''}</h3>
    <div class="fields">${field('Job title', `role:${r.id}:title`, r.title)}${field('Employer', `role:${r.id}:employer`, r.employer)}${field('Location', `role:${r.id}:location`, r.location)}${field('From', `role:${r.id}:start`, r.start)}${field('To', `role:${r.id}:end`, r.end)}</div>
    ${S.facts.filter(f => f.roleId === r.id).map(factRow).join('')}${newFact(S, r.id)}
    <div>${btn('Remove this job', 'delrole', r.id, 'link')}</div></div>`).join('')}<div>${btn('Add a job', 'addrole')}</div></section>
  <section class="panel"><h3>Everything else you bring</h3><p>Skills, volunteering, side projects, languages, anything from outside work.</p>${loose.map(factRow).join('')}${newFact(S, '')}</section>
  <section class="panel"><h3>Your details</h3>
    <div class="fields">${field('Name', 'profile::name', p.name, 'autocomplete="name"')}${['email', 'phone', 'location', 'link'].map(k => field({ email: 'Email', phone: 'Phone', location: 'Town or city', link: 'LinkedIn or website' }[k], `contact::${k}`, p.contact?.[k])).join('')}</div>
    ${p.education.map((e, i) => `<div class="fields">${field('School', `edu:${i}:school`, e.school)}${field('Qualification', `edu:${i}:credential`, e.credential)}${field('Dates', `edu:${i}:dates`, e.dates)}</div><div>${btn('Remove', 'deledu', i, 'link')}</div>`).join('')}
    <div>${btn('Add education', 'addedu')}</div>
    <label>Certificates and licences, one per line<textarea class="short" id="certs" data-save="profile::certs">${esc(p.certs.join('\n'))}</textarea></label></section>
  ${applying(S)}
  <details><summary>Replace my resume with a newer one</summary><section class="panel"><p>This replaces your details, jobs and the facts from your old resume. Your answers and anything you added stay.</p>${bring}</section></details>`;
}

function format(S) {
  const file = S.files[0], old = outdated(file, S.profile), pick = label => `<label>${label}<input type="file" id="format" accept=".docx"></label>`;
  if (!file) return `<section class="panel"><h3>Keep your resume's format</h3><p>Add your resume as a Word file, and every resume Jobler writes comes out looking like it: your fonts, headings, spacing and bullets, with new wording. Nothing else on this page changes.</p>${pick('Your resume, as a Word (.docx) file')}<small>Without one, resumes use Jobler's own plain layout.</small></section>`;
  return `<section class="panel"><h3>Your resume's format</h3><p>Resumes come out in the format of <b>${esc(file.name)}</b>.</p>
    ${old.length ? `<p class="warn">You've changed or removed something this file still shows: ${esc(old.join('; '))}. Change it in the Word file too, then add the file again.</p>` : ''}
    <details><summary>Use a different file</summary>${pick('Another Word (.docx) file')}<div>${btn("Go back to Jobler's own layout", 'dropformat', '', 'link')}</div></details></section>`;
}

const APPLY = { authorized: ['Are you allowed to work in the country you are applying in?', 'Yes, US citizen'], sponsor: ['Do you need visa sponsorship, now or later?', 'No'], start: ['When could you start?', 'Two weeks after an offer'], pay: ['What pay should forms say you expect?', '$65,000, or "negotiable"'], address: ['Street address and ZIP code, for forms that insist', ''], relocate: ['Would you relocate?', 'No'], travel: ['How much would you travel?', 'Up to 10%'], references: ['What should it say about references?', 'Available on request'] };

function applying(S) {
  const a = S.profile.apply || {};
  return `<section class="panel"><h3>Answers application forms always ask for</h3><p>Fill these in once and Claude uses them whenever it fills in a form for you. Anything left blank, it asks you.</p>
    <div class="fields">${Object.entries(APPLY).map(([k, [label, hint]]) => field(label, `apply::${k}`, a[k], `placeholder="${esc(hint)}"`)).join('')}</div>
    <label>Anything else that keeps coming up<textarea class="short" id="apply--other" data-save="apply::other" placeholder="I have a clean driving licence. I can work weekends.">${esc(a.other)}</textarea></label>
    <small>Don't put ID, bank or Social Security numbers here. Questions about race, gender, disability or veteran status are yours to answer or skip on the form.</small></section>`;
}

function goals(S) {
  const g = S.goals, area = (label, k, hint) => `<label>${label}<textarea id="goals-${k}" data-save="goals::${k}" placeholder="${hint}">${esc(g[k])}</textarea></label>`;
  const paths = { same: ['The same kind of work', 'Your resume leads with depth and results.'], up: ['A step up', 'It leads with times you already worked at the next level.'], new: ['A different field', "It leads with what carries over, in the new field's words."] };
  return `<div class="intro"><h2>Where you want to go</h2><p>This steers everything: which jobs score well, and which side of your experience each resume shows.</p></div>
  <div class="two even"><section class="panel"><label>What's the move?<select id="goals-path" data-save="goals::path">${Object.entries(paths).map(([k, v]) => opt(k, g.path, v[0])).join('')}</select></label><small>${paths[g.path]?.[1] || ''}</small>
    ${area('What roles are you after?', 'roles', 'Operations analyst, inventory planner')}
    ${area('Why this move?', 'why', "What you want more of, and what you're done with")}
    ${area('What should employers notice about you?', 'strengths', 'The work you are proudest of, or want to do more of')}
    ${area('Anything to play down or leave out?', 'avoid', 'Work you never want to do again')}</section>
  <section class="panel">${field('Lowest salary you would take, per year', 'goals::salary', g.salary, 'inputmode="numeric" placeholder="55000"')}${field('Where?', 'goals::location', g.location, 'placeholder="Town or city"')}
    <label>Remote work<select id="goals-remote" data-save="goals::remote">${opt('any', g.remote, 'Open to anything')}${opt('remote', g.remote, 'Remote only')}${opt('hybrid', g.remote, 'Hybrid or remote')}${opt('onsite', g.remote, 'On site')}</select></label>
    <fieldset><legend>What kinds of job do you want?</legend>${Object.entries(KINDS).map(([k, label]) => `<label class="tick"><input type="checkbox" id="kind-${k}" data-save="goals:${k}:types"${g.types?.includes(k) ? ' checked' : ''}>${label}</label>`).join('')}</fieldset>
    <small>Searches leave out the kinds you don't tick. Tick none to see them all. A posting that doesn't say what kind it is still shows.</small>
    <p class="small">Changes save as you go.</p></section></div>`;
}

const scoreBox = s => s?.total == null ? '<div class="score">–<small>not scored</small></div>' : `<div class="score">${s.total}<small>fit of 100</small></div>`;

function jobs(S) {
  const sorted = S.jobs.filter(todo).sort((a, b) => (b.score?.total ?? -1) - (a.score?.total ?? -1));
  return `<div class="intro"><h2>Jobs worth your time</h2><p>The score is how well a job fits you and your goals. It isn't the odds of being hired, which nobody can know.</p></div>
  <div class="two even"><section class="panel"><h3>Search the job boards</h3><p>Uses your Goals, through your own Indeed, ZipRecruiter and Dice connections.</p><div>${btn('Find jobs', 'search', '', 'main')}</div>${S.boardNotes.map(n => `<p class="small warn">${esc(n)}</p>`).join('')}<small>Jobs are found and scored with AI. Check the details with the employer before you apply.</small></section>
  <section class="panel"><h3>Add one you found</h3><p>From LinkedIn, a company site, anywhere.</p><label>Posting text<textarea id="posting" data-typed="posting">${esc(S.typed.posting)}</textarea></label>
    <label>Link, if you have it<input id="postingurl" data-typed="postingurl" value="${esc(S.typed.postingurl)}" placeholder="https://"></label><div>${btn('Add this job', 'paste')}</div></section></div>
  ${sorted.length > 1 ? `<div class="row">${btn('Score them all again', 'scoreall')}<small>Do this after changing your facts or goals.</small></div>` : ''}<section>${sorted.map(j => `<article class="job">${scoreBox(j.score)}<div><h3>${esc(j.title)}</h3><p>${esc([j.company, j.location, j.salary || 'pay not stated', j.posted].filter(Boolean).join(' · '))}</p>
    ${j.score ? `${j.score.blocker ? `<p class="warn">Likely blocker: ${esc(j.score.blocker)}</p>` : ''}<p>${esc(j.score.why)}</p><p class="small"><b>Your best card:</b> ${esc(j.score.strongest)}</p><p class="small"><b>Biggest gap:</b> ${esc(j.score.gap)}</p>${j.score.short ? '<p class="small">Scored from the short listing only.</p>' : ''}` : `<p>${esc(j.summary)}</p>`}
    ${j.pay ? `<p><b>Estimated pay:</b> ${esc([j.pay.low, j.pay.typical, j.pay.high].filter(Boolean).join(' / ') || 'nothing reliable found')}. ${esc(j.pay.note)} ${j.pay.sources.map(s => `<a href="${esc(s.url)}">${esc(s.title || 'Source')}</a>`).join(', ')}</p>` : ''}
    <div class="row">${btn(S.drafts.some(d => d.id === j.id) ? 'Open application' : 'Tailor my resume', 'open', j.id, 'main')}${out(j.url, 'View posting', j.id)}${btn(j.score ? 'Score again' : 'Score', 'score', j.id, 'link')}${j.pay ? '' : btn('Look up pay', 'pay', j.id, 'link')}${btn('I applied', 'applied', j.id, 'link')}${btn('Remove', 'deljob', j.id, 'link')}</div></div></article>`).join('') || '<p>No jobs waiting. Search the boards or paste a posting. Ones you applied for are under <a href="#applied">Applications</a>.</p>'}</section>`;
}

const STRENGTH = { direct: ['good', 'You have this'], carries: ['', 'Carries over'], gap: ['warn', 'Gap'] };

const stretch = s => s ? `<span class="note bad">Only keep this if it's true as written: ${esc(s)}</span>` : '';

const editor = d => (w, text, tag = 'span') => { const flags = (d.flags || []).filter(f => f.where === w); return `<${tag} class="${flags.length ? 'flag' : ''}" contenteditable="plaintext-only" role="textbox" aria-label="Edit this text" data-edit="${w}">${esc(text)}</${tag}>${flags.map(f => `<span class="note bad">${esc(f.problem)}</span>`).join('')}${stretch(d.stretches?.[w])}`; };

function resumePaper(S, d) {
  const p = S.profile, shape = shapeOf(S.files[0]), edit = editor(d), flags = w => (d.flags || []).filter(f => f.where === w);
  return `<article class="paper" aria-label="Your tailored resume"><div><h3>${esc(p.name || 'Your name')}</h3>${shape && !shape.headline ? '' : edit('headline', d.headline, 'div')}<div>${esc(contactLine(p))}</div></div>
    ${shape && !shape.summary ? '' : `<div>${edit('summary', d.summary, 'div')}</div>`}<h4>Experience</h4>
    ${shownRoles(p, d).map(r => `<div><div class="held"><span><b>${esc(r.title)}</b>, ${esc(r.employer)}</span><span>${esc(dates(r))}</span></div><ul>${r.bullets.map((b, i) => { const w = `role:${r.id}:${i}`; return `<li>${edit(w, b.text)}${stretch(b.stretch)}${b.move ? `<span class="note">${esc(b.move)}</span>` : ''}${btn('Remove line', 'delbullet', w, 'link note')}</li>`; }).join('')}</ul></div>`).join('')}
    <h4>Skills</h4><div>${(d.skills || []).map((s, i) => `${s.group && s.group !== d.skills[i - 1]?.group ? `${i ? '<br>' : ''}<b>${esc(s.group)}:</b> ` : ''}<span class="${flags(`skill:${i}`).length ? 'flag' : ''}">${esc(s.name)}</span> <button type="button" class="link note" style="display:inline;min-height:0;padding:0 6px 0 0" data-do="delskill" data-id="${i}" aria-label="Remove ${esc(s.name)}">remove</button>`).join(' ')}</div>
    ${p.education.length ? `<h4>Education</h4>${p.education.map(e => `<div>${esc(eduLine(e))}</div>`).join('')}` : ''}${p.certs.length ? `<h4>Certificates</h4><div>${esc(p.certs.join(', '))}</div>` : ''}</article>`;
}

const SPOT = w => ({ headline: 'Headline', summary: 'Summary', letter: 'Cover letter' }[w] || 'Bullet');

const hostOf = u => { try { return new URL(u).hostname; } catch { return ''; } };

function tailor(S) {
  const j = S.jobs.find(x => x.id === S.jobId);
  if (!j) return `<div class="intro"><h2>Pick a job to tailor for</h2><p>Each application gets its own resume and letter, built around what that employer needs.</p></div>
    <section>${S.jobs.filter(todo).map(x => `<article class="job">${scoreBox(x.score)}<div><h3>${esc(x.title)}</h3><p>${esc(x.company)}</p><div>${btn('Tailor for this', 'open', x.id)}</div></div></article>`).join('') || '<p>Add a job on the <a href="#jobs">Jobs tab</a> first.</p>'}</section>`;
  const d = S.drafts.find(x => x.id === j.id), plan = d?.plan;
  const head = `<div class="intro"><div>${btn('← All jobs', 'open', '', 'link')}</div><h2>${esc(j.title)}</h2><p>${esc([j.company, j.location, j.salary].filter(Boolean).join(' · '))}</p><div class="row">${out(j.url, 'View posting', j.id)}<label class="row" style="display:flex">Status <select id="status" style="width:auto" data-save="job:${j.id}:status">${Object.entries(STATUS).map(([k, v]) => opt(k, j.status, v)).join('')}</select></label></div></div>`;
  if (!j.text) return `${head}<section class="panel"><h3>Add the full posting</h3><p>The listing only has a summary. Tailoring needs the whole thing.</p>${['Indeed', 'Dice'].includes(j.board) ? `<div>${btn(`Get it from ${j.board}`, 'full', j.id, 'main')}</div>` : ''}<label>Posting text<textarea id="text-${j.id}" data-typed="text${j.id}">${esc(S.typed['text' + j.id])}</textarea></label><div>${btn('Use this text', 'usetext', j.id)}</div></section>`;
  if (!plan) return `${head}<section class="panel"><h3>First, a plan</h3><p>Claude reads the posting for what they're really hiring for, then goes through everything you've done to find what speaks to it. You'll see the match before anything is written.</p><div>${btn('Plan my application', 'plan', j.id, 'main')}</div></section>`;
  const voice = `<label>How bold should the wording be?<select id="voice" data-save="draft:${j.id}:voice">${opt('close', d.voice, 'Close to my own words')}${opt('confident', d.voice, 'Confident')}${opt('bold', d.voice, 'The strongest honest version')}</select></label>`;
  const left = `<div class="col"><section class="panel"><h3>Your angle</h3><p>${esc(plan.angle)}</p><p class="small"><b>What they're hiring for:</b> ${esc(plan.hiringFor)}</p>${plan.leaveOut ? `<p class="small"><b>Play down:</b> ${esc(plan.leaveOut)}</p>` : ''}</section>
    ${plan.questions.length ? `<section class="panel"><h3>Could any of these be true?</h3><p>These could close a gap. Skip the ones that aren't you.</p>${questions(S, plan.questions, 'gap')}<div>${btn('Save and update the plan', 'keepgaps', j.id)}</div></section>` : ''}
    <section><h3>What they want, and what you have</h3>${plan.needs.map(n => `<div class="need"><span><b>${esc(n.need)}</b>${n.must ? '' : ' <small>nice to have</small>'}</span><span class="small ${STRENGTH[n.strength][0]}">${STRENGTH[n.strength][1]}${n.bridge ? `: ${esc(n.bridge)}` : ''}</span></div>`).join('')}</section>
    <div>${btn('Redo the plan', 'plan', j.id, 'link')}</div></div>`;
  if (!d.written && !d.letter) return `${head}<div class="two even">${left}<section class="panel"><h3>Nothing written yet</h3><p>Check the angle and answer any questions you can. The better the facts, the better the resume.</p>${voice}
    <div class="row">${btn('Write my resume', 'write', j.id, 'main')}${btn('Write my cover letter', 'writeletter', j.id)}</div><small>They're written separately, so you can redo one and keep the other.</small></section></div>`;
  const shape = shapeOf(S.files[0]), shown = x => !(shape && ['headline', 'summary'].includes(x.where) && !shape[x.where]), page = S.view === 'page';
  const resume = `<section class="col"><h3>Resume</h3>${d.written ? `<div class="row">${btn('Download resume', 'docx', '', 'main')}${btn(page ? 'Back to editing' : 'See the finished page', 'view', page ? 'edit' : 'page')}${btn('Copy', 'copy', '', 'link')}${btn('Write it again', 'write', j.id, 'link')}</div>
    <small>${page ? 'This is the file you download, drawn by Jobler. Word may break lines and line up dates a little differently.' : `Click any text to edit it. The notes under each line are for you and don't go in the file. Writing it again replaces your edits here, and leaves the letter alone.${shape ? '' : ' To get it in the format of your own resume, add the Word file on the <a href="#you">You tab</a>.'}`}</small>${page ? '<div id="page" class="page" aria-label="The finished resume"><p>Drawing the page…</p></div>' : resumePaper(S, d)}`
    : `<section class="panel"><p>Not written yet.</p><div>${btn('Write my resume', 'write', j.id, 'main')}</div></section>`}</section>`;
  const letter = `<section class="col"><h3>Cover letter</h3>${d.letter ? `<div class="row">${btn('Download letter', 'letter')}${btn('Copy', 'copyletter', '', 'link')}${btn('Write it again', 'writeletter', j.id, 'link')}</div><small>Writing it again replaces your edits here, and leaves the resume alone.</small><article class="paper" aria-label="Your cover letter">${editor(d)('letter', d.letter, 'div')}</article>`
    : `<section class="panel"><p>Not written yet. Not every job asks for one.</p><div>${btn('Write my cover letter', 'writeletter', j.id)}</div></section>`}</section>`;
  const right = `<div class="col" style="gap:40px">${resume}${letter}</div>`;
  const cover = coverage(plan.terms, d), flagged = (d.flags || []).filter(shown);
  const opinion = (part, r) => `${r ? `<p><b>Ten-second impression${part === 'letter' ? ' of the letter' : ''}:</b> ${esc(r.impression)}</p>` : ''}
    ${(r?.issues || []).map((x, i) => shown(x) ? `<div class="issue"><p><b>${SPOT(x.where)}:</b> ${esc(x.problem)}</p><blockquote>${esc(x.fix)}</blockquote><div class="row">${btn('Use this', 'fix', `${part}:${i}`)}${btn('Keep mine', 'skip', `${part}:${i}`, 'link')}</div></div>` : '').join('')}
    <div>${btn(`Check the ${part}${r ? ' again' : ''}`, 'review', part, r ? 'link' : '')}</div>`;
  const check = `<section class="panel"><h3>${[d.review, d.letterReview].some(r => r?.issues.some(shown)) ? 'Worth fixing before you send it' : 'Second opinion'}</h3>${d.written ? opinion('resume', d.review) : ''}${d.letter ? opinion('letter', d.letterReview) : ''}
    ${flagged.length ? `<p class="warn">${flagged.length} ${flagged.length === 1 ? 'line needs' : 'lines need'} your eye. They're marked on the page.</p>` : `<p class="good">${d.written ? 'Every line cites your facts, and the numbers match them.' : 'The numbers in it match your facts.'}</p>`}
    ${d.written ? `<p class="small"><b>Their words you use:</b> ${esc(cover.used.join(', ') || 'none')}</p>${cover.missing.length ? `<p class="small"><b>Not used:</b> ${esc(cover.missing.join(', '))}. Add one only if it's true of you.</p>` : ''}` : ''}</section>`;
  const form = `<section class="panel"><h3>Questions on their form</h3><label>Paste a question<textarea class="short" id="question" data-typed="question" placeholder="Why do you want to work here?">${esc(S.typed.question)}</textarea></label><div>${btn('Draft an answer', 'answer', j.id)}</div>
    ${(d.answers || []).map((x, i) => `<div class="issue"><p><b>${esc(x.q)}</b></p><blockquote>${esc(x.a)}</blockquote><div>${btn('Copy', 'copyanswer', i, 'link')}</div></div>`).join('')}</section>`;
  const hosted = /(^|\.)(indeed|linkedin)\.com$/.test(hostOf(j.applyUrl));
  const send = `<section class="panel"><h3>Send it</h3>
    ${j.direct ? '<p>This one can go straight through ZipRecruiter, with no form to fill in.</p>' : `<label>The employer's own application page<input id="applyurl" data-save="job:${j.id}:applyUrl" value="${esc(j.applyUrl)}" placeholder="https://"></label>
    <small>${j.board === 'Indeed' ? 'On the Indeed posting, press "Apply on company site" and paste the address it opens. ' : 'Open the posting, press Apply, and paste the address it opens. '}If you leave it blank, Claude looks for the job on the employer's site.</small>`}
    ${hosted ? '<p class="warn">Claude can\'t fill in forms on Indeed or LinkedIn, because both ban it. Apply there yourself with the files and answers here, or find the job on the employer\'s own site.</p>' : ''}
    <ol><li>${d.written ? `Download your resume${d.letter ? ' and letter' : '. Write a letter too if they ask for one'}.` : 'Write your resume first, then download it with the letter.'}</li><li>Copy the request and paste it into a new chat in the Claude desktop app, with the Jobler plugin installed.</li><li>Claude fills in the form and shows you every answer. Nothing is sent until you say yes.</li></ol>
    <div>${btn('Copy the request', 'handoff', j.id, 'main')}</div></section>`;
  return `${head}<div class="two"><div class="col">${check}${send}${form}<section class="panel">${voice}<small>Used the next time you write either one.</small></section><details><summary>The plan behind this</summary>${left}</details></div>${right}</div>`;
}

function applied(S) {
  const mine = S.jobs.filter(j => j.status !== 'new');
  return `<div class="intro"><h2>Your applications</h2><p>Keep the status up to date and you'll see which kinds of job answer you.</p></div>
  <section>${mine.map(j => `<article class="job">${scoreBox(j.score)}<div><h3>${esc(j.title)}</h3><p>${esc(j.company)}${j.applied ? ` · applied ${new Date(j.applied).toLocaleDateString()}` : ''}</p>
    <div class="row"><select aria-label="Status" style="width:auto" id="st-${j.id}" data-save="job:${j.id}:status">${Object.entries(STATUS).map(([k, v]) => opt(k, j.status, v)).join('')}</select>${btn('Open', 'open', j.id)}${out(j.url, 'Go to posting', j.id)}</div></div></article>`).join('') || '<p>Nothing here yet. Jobs move here once you write a resume for them.</p>'}</section>`;
}

const VIEWS = { you, goals, jobs, tailor, applied };

/// Shows the very file they'd download, so what they see is what they send.
async function drawPage(S, box) {
  try {
    const blob = await makeResume(S.drafts.find(d => d.id === S.jobId)), sheet = document.createElement('div');
    await showDocx(blob, sheet.attachShadow({ mode: 'open' }));
    if (!box.isConnected) return;
    box.replaceChildren(sheet);
    // Shrunk to fit, so a whole line shows without scrolling sideways.
    const wide = Math.max(...[...sheet.shadowRoot.querySelectorAll('section')].map(x => x.offsetWidth));
    if (wide > box.clientWidth) sheet.style.zoom = box.clientWidth / wide;
  } catch (e) { console.error(e); if (box.isConnected) box.innerHTML = '<p class="warn">The page could not be drawn here. Download it to see it in Word.</p>'; }
}

export function draw(S) {
  for (const a of document.querySelectorAll('nav a')) a.toggleAttribute('aria-current', a.hash === `#${S.tab}`);
  const main = document.getElementById('main');
  if (S.stuck) { main.innerHTML = `<div class="intro"><h2>Your saved work didn't load</h2><p>Nothing is lost. Jobler stopped here so it can't save over what you have.</p><div>${btn('Try again', 'retry', '', 'main')}</div></div>`; return; }
  const open = [...main.querySelectorAll('details')].map(d => d.open), was = document.activeElement, spot = was?.id && main.contains(was) ? [was.id, was.selectionStart, was.selectionEnd] : null;
  main.innerHTML = VIEWS[S.tab](S) + `<footer class="small">${S.saved ? 'Your resume and jobs are saved privately to your Claude account.' : 'Not signed in to Claude: nothing here is being saved.'} Jobler ${S.version}</footer>`;
  main.querySelectorAll('details').forEach((d, i) => { d.open = !!open[i]; });
  const page = document.getElementById('page');
  if (page) drawPage(S, page);
  // Put the cursor back where it was.
  const el = spot && document.getElementById(spot[0]);
  if (el) { el.focus({ preventScroll: true }); if (spot[1] != null) try { el.setSelectionRange(spot[1], spot[2]); } catch { /* not a text box */ } }
}
