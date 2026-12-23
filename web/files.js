/// Reads resume files (PDF, Word, text) and writes Word files in Jobler's own layout: one column, real text, no tables, so screening software can read them.
import { docxText } from './layout.js';

const CDN = {
  pdf: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  docx: 'https://cdn.jsdelivr.net/npm/docx@8.5.0/build/index.umd.js',
};
export const script = src => new Promise((ok, no) => {
  if (document.querySelector(`script[src="${src}"]`)?.dataset.ready) return ok();
  const s = document.createElement('script');
  s.src = src; s.onload = () => { s.dataset.ready = 1; ok(); }; s.onerror = () => no(new Error('A needed file could not load. Check your connection.'));
  document.head.append(s);
});

export async function readFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.pdf')) {
    await script(CDN.pdf);
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = CDN.pdf.replace('pdf.min', 'pdf.worker.min');
    const pdf = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const { items } = await (await pdf.getPage(i)).getTextContent();
      pages.push(items.map(t => t.str + (t.hasEOL ? '\n' : '')).join(''));
    }
    return pages.join('\n');
  }
  if (name.endsWith('.docx')) return docxText(await file.arrayBuffer());
  if (/\.(txt|md)$/.test(name)) return file.text();
  throw new Error('Use a PDF, Word (.docx) or text file, or paste the text instead.');
}

export const dates = r => [r.start, r.end].filter(Boolean).join(' – ');
export const contactLine = p => ['location', 'phone', 'email', 'link'].map(k => p.contact?.[k]).filter(Boolean).join('  |  ');

export function plainText(p, d) {
  return [p.name, ...(d.headline ? [d.headline] : []), contactLine(p), '', ...(d.summary ? [d.summary, ''] : []), 'EXPERIENCE',
    ...shownRoles(p, d).flatMap(r => ['', `${r.title}, ${r.employer}${r.location ? `, ${r.location}` : ''}`, dates(r), ...r.bullets.map(b => `- ${b.text}`)]),
    '', 'SKILLS', ...skillLines(d),
    ...(p.education?.length ? ['', 'EDUCATION', ...p.education.map(eduLine)] : []),
    ...(p.certs?.length ? ['', 'CERTIFICATES', ...p.certs] : [])].join('\n');
}
/// Skills by group, for resumes that sort them ("Tools: Excel, SAP").
export const skillLines = d => { const by = Map.groupBy(d.skills || [], s => s.group || ''); return [...by].map(([g, l]) => `${g ? `${g}: ` : ''}${l.map(s => s.name).join(', ')}`); };
export const eduLine = e => [e.credential, e.school, e.dates].filter(Boolean).join(', ');

/// Titles, employers and dates always come from the person's own details, never from Claude's draft.
export const shownRoles = (p, d) => (p.roles || []).map(r => ({ ...r, bullets: d.roles?.find(x => x.roleId === r.id)?.bullets || [] }));

async function build(children) {
  const D = window.docx;
  return D.Packer.toBlob(new D.Document({
    styles: { default: { document: { run: { font: 'Calibri', size: 22 }, paragraph: { spacing: { after: 80, line: 264 } } } } },
    sections: [{ properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 1000, bottom: 1000, left: 1080, right: 1080 } } }, children }],
  }));
}
const head = (p, headline) => {
  const { Paragraph, TextRun } = window.docx;
  return [new Paragraph({ spacing: { after: 20 }, children: [new TextRun({ text: p.name || '', bold: true, size: 36 })] }),
    ...(headline ? [new Paragraph({ spacing: { after: 20 }, children: [new TextRun({ text: headline, size: 24 })] })] : []),
    new Paragraph({ spacing: { after: 200 }, children: [new TextRun({ text: contactLine(p), size: 20 })] })];
};

export async function resumeDocx(p, d) {
  await script(CDN.docx);
  const { Paragraph, TextRun, HeadingLevel, TabStopType, BorderStyle } = window.docx;
  const h = text => new Paragraph({ heading: HeadingLevel.HEADING_2, keepNext: true, spacing: { before: 220, after: 80 }, border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: '888888', space: 2 } }, children: [new TextRun({ text, bold: true, size: 24, color: '000000', font: 'Calibri' })] });
  const para = text => new Paragraph({ children: [new TextRun(text)] });
  return build([...head(p, d.headline), ...(d.summary ? [para(d.summary)] : []), h('Experience'),
    ...shownRoles(p, d).flatMap(r => [
      new Paragraph({ keepNext: true, spacing: { before: 120, after: 40 }, tabStops: [{ type: TabStopType.RIGHT, position: 10080 }], children: [new TextRun({ text: r.title || '', bold: true }), new TextRun(`, ${r.employer || ''}${r.location ? `, ${r.location}` : ''}`), new TextRun(`\t${dates(r)}`)] }),
      ...r.bullets.map(b => new Paragraph({ bullet: { level: 0 }, spacing: { after: 40 }, children: [new TextRun(b.text)] }))]),
    ...(d.skills?.length ? [h('Skills'), ...skillLines(d).map(para)] : []),
    ...(p.education?.length ? [h('Education'), ...p.education.map(e => para(eduLine(e)))] : []),
    ...(p.certs?.length ? [h('Certificates'), ...p.certs.map(para)] : [])]);
}

export async function letterDocx(p, d, job) {
  await script(CDN.docx);
  const { Paragraph, TextRun } = window.docx;
  const lines = [`Dear ${job.company || 'Hiring'} team,`, ...String(d.letter || '').split(/\n+/).filter(Boolean), 'Sincerely,', p.name || ''];
  return build([...head(p), ...lines.map(t => new Paragraph({ spacing: { after: 180 }, children: [new TextRun(t)] }))]);
}
