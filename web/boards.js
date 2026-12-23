/// Reads each job board's results in code, so Claude only ever picks from a list and can't miscopy a title or a link.
/// Shapes seen live 2026-12-22: Indeed sends markdown, Dice and ZipRecruiter send JSON.

export const BOARDS = { Indeed: ['search_jobs', 'get_job_details'], ZipRecruiter: ['search_jobs'], Dice: ['search_jobs', 'get_job_details'] };

const str = x => typeof x === 'string' ? x.trim() : '';
const link = x => /^https:\/\//.test(str(x)) ? str(x) : '';
const money = n => `$${Math.round(n).toLocaleString('en-US')}`;

/// A tool's answer as text or, where it is JSON, as an object.
export function open(result) {
  const text = (Array.isArray(result?.content) ? result.content : []).filter(c => c.type === 'text').map(c => c.text).join('\n');
  let v = result?.structuredContent ?? text;
  if (typeof v === 'string') try { v = JSON.parse(v); } catch { return v; }
  v = v?.structuredContent ?? v;
  return typeof v?.result === 'string' ? v.result : v;
}

const READ = {
  Indeed: v => String(v).split(/(?=\*\*Job Title:\*\*)/).map(b => {
    const f = k => { const x = str(b.match(new RegExp(`\\*\\*${k}:\\*\\*([^\\n]*)`))?.[1]); return /^(n\/a|none)$/i.test(x) ? '' : x; };
    return { boardId: f('Job Id'), title: f('Job Title'), company: f('Company'), location: f('Location'), posted: f('Posted on'), salary: f('Compensation'), url: link(f('View Job URL')), summary: f('Job Type') };
  }),
  Dice: v => (v?.data || []).map(j => ({ boardId: str(j.guid), title: str(j.title), company: str(j.companyName), location: str(j.jobLocation?.displayName) || (j.isRemote ? 'Remote' : ''), posted: str(j.postedDate).slice(0, 10),
    salary: /provided in the description/i.test(j.salary || '') ? '' : str(j.salary), url: link(j.detailsPageUrl), summary: [str(j.employmentType), str(j.summary).replace(/\\'/g, "'")].filter(Boolean).join('. ') })),
  ZipRecruiter: v => (v?.results || []).map(j => ({ boardId: str(j.listing_key), title: str(j.title), company: str(j.company), location: [str(j.location), j.is_remote ? 'remote' : ''].filter(Boolean).join(', '), posted: Number.isFinite(j.days_ago) ? `${j.days_ago} days ago` : '',
    salary: [j.salary?.min_annual, j.salary?.max_annual].filter(Boolean).map(money).join(' - ') + (j.salary?.min_annual || j.salary?.max_annual ? ' a year' : ''), url: link(j.job_redirect_url), summary: [str(j.job_type), str(j.benefits)].filter(Boolean).join('. '), direct: j.is_external === false })),
};
export const readResults = (board, result) => READ[board](open(result)).filter(j => j.title && j.boardId).map(j => ({ board, ...j }));

/// Indeed's job ids only last for one search session, so a posting counts only if it names the same job and company.
export const isFor = (text, j) => text.length > 300 && [j.title, j.company].every(x => text.toLowerCase().includes(x.toLowerCase()));

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', bull: '•' };
const plain = html => html.replace(/<li[^>]*>/gi, '\n- ').replace(/<\/(p|div|ul|ol|h\d)>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m).replace(/\n\s*\n+/g, '\n').trim();

/// The full posting from a details call, or '' if it isn't this job's.
export function readPosting(j, result) {
  const v = open(result);
  if (j.board === 'Indeed') return isFor(String(v), j) ? String(v) : '';
  const body = plain(str(v?.description));
  return body.length > 200 ? `${j.title}\n${j.company}\n${body}\nSkills: ${(v.skills || []).map(s => s.name).join(', ')}` : '';
}

export function selftest() {
  const is = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, wanted ${JSON.stringify(b)}`); };
  const text = t => ({ content: [{ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t) }] });
  const indeed = text({ result: '**Job Title:** A "B" Analyst\n     **Job Id:** JOBSEARCH_1\n     **Company:** C & D\n     **Location:** X, OH\n     **Posted on:** May 1, 2026\n     **Job Type:** N/A\n     **Compensation:** $28 an hour\n     **View Job URL:** https://to.indeed.com/a\n\n\n**Job Title:** Two\n     **Job Id:** JOBSEARCH_2\n     **Company:** E\n' });
  const got = readResults('Indeed', indeed);
  is([got.length, got[0].title, got[0].company, got[0].salary, got[0].summary, got[0].url, got[1].url], [2, 'A "B" Analyst', 'C & D', '$28 an hour', '', 'https://to.indeed.com/a', ''], 'Indeed');
  const zip = { results: [{ listing_key: 'k', title: 'T', company: 'C', location: 'L', is_remote: true, salary: { min_annual: 57283.2, max_annual: null }, job_redirect_url: 'https://z', days_ago: 2, is_external: false }] };
  is(readResults('ZipRecruiter', text({ structuredContent: zip })), readResults('ZipRecruiter', { content: [], structuredContent: zip }), 'ZipRecruiter either way');
  is([readResults('ZipRecruiter', text(zip))[0].salary, readResults('ZipRecruiter', text(zip))[0].direct], ['$57,283 a year', true], 'ZipRecruiter');
  is(readResults('Dice', text({ data: [{ guid: 'g', title: 'T', companyName: 'C', jobLocation: null, isRemote: true, salary: 'Compensation information provided in the description', detailsPageUrl: 'javascript:x' }] }))[0], { board: 'Dice', boardId: 'g', title: 'T', company: 'C', location: 'Remote', posted: '', salary: '', url: '', summary: '' }, 'Dice');
  is(readResults('Dice', text('sorry')), [], 'nonsense');
  is(readPosting({ board: 'Indeed', title: 'T', company: 'C' }, text({ result: 'Other job entirely '.repeat(30) })), '', 'wrong posting refused');
  is(readPosting({ board: 'Dice', title: 'T', company: 'C' }, text({ description: `<ul><li>One &amp; two</li><li>${'x'.repeat(200)}</li></ul>`, skills: [{ name: 'S' }] })).startsWith('T\nC\n- One & two\n- xxx'), true, 'Dice posting');
  return 'boards ok';
}
