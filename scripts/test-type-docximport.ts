#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type: opening a Word .docx.  node scripts/test-type-docximport.ts
//
// The reader (type/src/docximport.ts) is DOM-free, so every mapping and every
// hostile input is checked here against .docx files built in this rig with the
// kernel's own zip writer. What it exists to prevent, in order of cost:
//
//   1. A REDLINE THAT ARRIVES FLATTENED. w:ins / w:del must become ins / del
//      marks with their author and date, and deleted text must STAY in the
//      block (marked), or the recipient cannot see what the other side cut.
//   2. Comments that lose their anchor or their replies.
//   3. Hostile files: a DOCTYPE (entity expansion), a javascript: link, nesting
//      deep enough to overflow a recursive parser, a non-zip, invalid UTF-8 —
//      each must refuse or import cleanly, never throw something unexpected,
//      never hang.
//   4. Output the format itself would repair: every import must pass parseDoc
//      with nothing repaired, and no block text may contain "\n" (the format
//      has no soft line break yet).

import { writeZip } from '../kernel/src/convert/zip.ts';
import { importDocx, docxHref, DocxError } from '../type/src/docximport.ts';
import { parseDoc, type TypeDoc } from '../type/src/model.ts';
import { readThreads } from '../type/src/comments.ts';
import { readerText } from '../type/src/model.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const NSS = `xmlns:w="${W}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
  `xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml" ` +
  `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ` +
  `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
  `xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"`;
const enc = new TextEncoder();
const RT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

interface Fx { body: string; styles?: string; numbering?: string; footnotes?: string; comments?: string; commentsExt?: string;
  settings?: string; core?: string; rels?: string; extra?: Record<string, Uint8Array> }

async function docx(fx: Fx): Promise<Uint8Array> {
  const rels = [
    `<Relationship Id="rS" Type="${RT}/styles" Target="styles.xml"/>`,
    `<Relationship Id="rN" Type="${RT}/numbering" Target="numbering.xml"/>`,
    `<Relationship Id="rF" Type="${RT}/footnotes" Target="footnotes.xml"/>`,
    `<Relationship Id="rC" Type="${RT}/comments" Target="comments.xml"/>`,
    `<Relationship Id="rX" Type="http://schemas.microsoft.com/office/2011/relationships/commentsExtended" Target="commentsExtended.xml"/>`,
    `<Relationship Id="rT" Type="${RT}/settings" Target="settings.xml"/>`,
    fx.rels ?? '',
  ].join('');
  const e = (name: string, s: string) => ({ name, data: enc.encode(s) });
  const entries = [
    e('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
    e('_rels/.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="${RT}/officeDocument" Target="word/document.xml"/></Relationships>`),
    e('word/_rels/document.xml.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`),
    e('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NSS}><w:body>${fx.body}</w:body></w:document>`),
  ];
  if (fx.styles) entries.push(e('word/styles.xml', `<w:styles ${NSS}>${fx.styles}</w:styles>`));
  if (fx.numbering) entries.push(e('word/numbering.xml', `<w:numbering ${NSS}>${fx.numbering}</w:numbering>`));
  if (fx.footnotes) entries.push(e('word/footnotes.xml', `<w:footnotes ${NSS}>${fx.footnotes}</w:footnotes>`));
  if (fx.comments) entries.push(e('word/comments.xml', `<w:comments ${NSS}>${fx.comments}</w:comments>`));
  if (fx.commentsExt) entries.push(e('word/commentsExtended.xml', `<w15:commentsEx ${NSS}>${fx.commentsExt}</w15:commentsEx>`));
  if (fx.settings) entries.push(e('word/settings.xml', `<w:settings ${NSS}>${fx.settings}</w:settings>`));
  if (fx.core) entries.push(e('docProps/core.xml', `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">${fx.core}</cp:coreProperties>`));
  for (const [name, data] of Object.entries(fx.extra ?? {})) entries.push({ name, data });
  return writeZip(entries, { store: true });
}

const p = (inner: string, pPr = '') => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${inner}</w:p>`;
const r = (text: string, rPr = '') => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`;

/** import, and assert the result is a document the format accepts as-is */
async function imp(fx: Fx, label: string, name?: string) {
  const res = await importDocx(await docx(fx), { name });
  const parsed = parseDoc(JSON.stringify(res.doc));
  ok(parsed.ok && parsed.repaired.length === 0, `${label}: parseDoc accepts it with nothing repaired${parsed.ok && parsed.repaired.length ? ` (${parsed.repaired.join('; ')})` : ''}`);
  ok(res.doc.body.every(b => !/[\r\n]/.test(b.text)), `${label}: no block text contains a line break`);
  return res;
}
const kinds = (d: TypeDoc) => d.body.map(b => b.kind + (b.level ? b.level : '')).join(' ');

const STYLES = `
  <w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>
  <w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/></w:style>
  <w:style w:type="paragraph" w:styleId="berschrift2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/></w:style>
  <w:style w:type="paragraph" w:styleId="Kapitel"><w:name w:val="Kapitel"/><w:pPr><w:outlineLvl w:val="2"/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading5"><w:name w:val="heading 5"/></w:style>
  <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/></w:style>
  <w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/></w:style>
  <w:style w:type="paragraph" w:styleId="MyQuote"><w:name w:val="Clause quote"/><w:basedOn w:val="Quote"/></w:style>
  <w:style w:type="paragraph" w:styleId="ListBullet"><w:name w:val="List Bullet"/><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style>`;
const NUMBERING = `
  <w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>
  <w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="lowerLetter"/></w:lvl></w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>`;

H('paragraph styles → kinds');
{
  const { doc, report } = await imp({ styles: STYLES, body:
    p(r('Agreement'), '<w:pStyle w:val="Title"/>') +
    p(r('One'), '<w:pStyle w:val="Heading1"/>') +
    p(r('Two (German id)'), '<w:pStyle w:val="berschrift2"/>') +
    p(r('Three (outline level)'), '<w:pStyle w:val="Kapitel"/>') +
    p(r('Five'), '<w:pStyle w:val="Heading5"/>') +
    p(r('Quoted'), '<w:pStyle w:val="MyQuote"/>') +
    p(r('Undefined id'), '<w:pStyle w:val="Heading2"/>') +
    p(r('Body'))
  }, 'styles');
  ok(kinds(doc) === 'h1 h1 h2 h3 h3 quote h2 para', `kinds by name, basedOn, outline level and Word's own id (${kinds(doc)})`);
  ok(report.includes('Headings below level 3 were imported as level-3 headings.'), 'a level-5 heading is reported');
  ok(doc.title === 'Agreement', 'with no core title, the first heading names the document');
  ok(doc.body[0].role === 'title' && doc.body[1].role === undefined, 'Word\'s Title is a title-roled h1; Heading 1 is a plain h1');
  ok(doc.type?.family === '"Calibri", sans-serif' && doc.type.size === 14.7, `the default font and size come across (${JSON.stringify(doc.type)})`);
}

H('lists');
{
  const { doc } = await imp({ styles: STYLES, numbering: NUMBERING, body:
    p(r('a'), '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>') +
    p(r('b'), '<w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr>') +
    p(r('c'), '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr>') +
    p(r('d'), '<w:numPr><w:ilvl w:val="1"/><w:numId w:val="2"/></w:numPr>') +
    p(r('e'), '<w:pStyle w:val="ListBullet"/>') +
    p(r('f'), '<w:numPr><w:ilvl w:val="9"/><w:numId w:val="2"/></w:numPr>') +
    p(r('g'), '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="0"/></w:numPr>')
  }, 'lists');
  ok(kinds(doc) === 'ul ul1 ol ol1 ul ol5 para', `bullets, numbers, levels, a style's numbering, a clamp, numId 0 (${kinds(doc)})`);
}

H('marks and links');
{
  const { doc, report } = await imp({ body: p(
    r('Bold', '<w:b/>') + r(' notbold', '<w:b w:val="0"/>') + r(' it', '<w:i/>') + r(' und', '<w:u w:val="single"/>') +
    r(' nou', '<w:u w:val="none"/>') + r(' gone', '<w:strike/>') + r(' gone2', '<w:dstrike/>') +
    '<w:hyperlink r:id="L1">' + r(' web') + '</w:hyperlink>' +
    '<w:hyperlink r:id="L2">' + r(' js') + '</w:hyperlink>' +
    '<w:hyperlink r:id="L3">' + r(' mail') + '</w:hyperlink>' +
    '<w:hyperlink r:id="L4">' + r(' data') + '</w:hyperlink>' +
    '<w:hyperlink r:id="L5">' + r(' rel') + '</w:hyperlink>' +
    '<w:hyperlink r:id="L6">' + r(' vb') + '</w:hyperlink>' +
    '<w:hyperlink r:id="L7">' + r(' file') + '</w:hyperlink>' +
    '<w:hyperlink r:id="L8">' + r(' tab') + '</w:hyperlink>' +
    '<w:r><w:tab/><w:t>x</w:t></w:r>' +
    '<w:r><w:t>line\none</w:t></w:r>'),
    rels: [['L1', 'https://example.com/a?b=1'], ['L2', 'javascript:alert(1)'], ['L3', 'mailto:a@b.example'],
      ['L4', 'data:text/html,<b>x</b>'], ['L5', 'other.docx'], ['L6', 'vbscript:msgbox(1)'], ['L7', 'file:///etc/passwd'],
      ['L8', 'java\tscript:alert(1)']]
      .map(([id, t]) => `<Relationship Id="${id}" Type="${RT}/hyperlink" Target="${t.replace(/</g, '&lt;').replace(/>/g, '&gt;')}" TargetMode="External"/>`).join(''),
  }, 'marks');
  const b0 = doc.body[0];
  const has = (t: string, word: string) => b0.marks?.some(m => m.t === t && b0.text.slice(m.from, m.to).includes(word)) ?? false;
  ok(has('b', 'Bold') && !has('b', 'notbold'), 'bold, and w:val="0" is not bold');
  ok(has('i', 'it') && has('u', 'und') && !has('u', 'nou'), 'italic, underline, and u="none" is not underlined');
  ok(has('s', 'gone') && has('s', 'gone2'), 'strike and double strike → s');
  const links = (b0.marks ?? []).filter(m => m.t === 'link').map(m => `${b0.text.slice(m.from, m.to).trim()}=${m.href}`);
  ok(links.join(' ') === 'web=https://example.com/a?b=1 mail=mailto:a@b.example', `only http(s) and mailto survive as links (${links.join(' ')})`);
  for (const w of ['js', 'data', 'rel', 'vb', 'file', 'tab']) ok(b0.text.includes(` ${w}`) && !has('link', ` ${w}`), `"${w}" link target is plain text, the words kept`);
  ok(report.includes('A link with an unsupported or unsafe address was kept as plain text.'), 'and the report says so');
  ok(b0.text.includes('\tx'), 'a tab is a tab');
  ok(b0.text.includes('line one'), 'a newline inside w:t is whitespace, not a break');
  for (const t of ['javascript:', 'data:', 'vbscript:', 'file:', 'other.docx']) ok(docxHref(t) === null, `docxHref refuses ${t}`);
  ok(docxHref('HTTPS://Example.com') !== null && docxHref('http://x.example') !== null, 'and accepts http(s) in any case');
}

H('tracked changes');
{
  const body = p(
    r('The fee is ') +
    '<w:del w:id="1" w:author="Opposing Counsel" w:date="2026-12-01T10:00:00Z"><w:r><w:delText>$5,000</w:delText></w:r></w:del>' +
    '<w:ins w:id="2" w:author="Opposing Counsel" w:date="2026-12-01T10:00:00Z">' + r('$7,500') + '</w:ins>' +
    r(' per month.') +
    '<w:ins w:id="3" w:author="Our Side">' + r(' Net 30.') + '</w:ins>' +
    '<w:moveFrom w:id="4" w:author="X">' + r(' moved') + '</w:moveFrom>');
  const untracked = await imp({ body }, 'revisions, tracking off');
  const b0 = untracked.doc.body[0];
  const ins = b0.marks!.filter(m => m.t === 'ins'), del = b0.marks!.filter(m => m.t === 'del');
  ok(b0.text === 'The fee is $5,000$7,500 per month. Net 30. moved', `deleted text STAYS in the block (${JSON.stringify(b0.text)})`);
  ok(del.some(m => b0.text.slice(m.from, m.to) === '$5,000' && m.by === 'Opposing Counsel' && m.at === '2026-12-01T10:00:00Z'), 'w:del → a del mark with author and date');
  ok(ins.some(m => b0.text.slice(m.from, m.to) === '$7,500' && m.by === 'Opposing Counsel'), 'w:ins → an ins mark with its author');
  ok(ins.some(m => b0.text.slice(m.from, m.to) === ' Net 30.' && m.by === 'Our Side' && m.at === undefined), 'two authors stay two changes; a missing date is absent, not ""');
  ok(del.some(m => b0.text.slice(m.from, m.to) === ' moved'), 'moved-from text is a deletion');
  ok(readerText(b0) === 'The fee is $7,500 per month. Net 30.', `the reader text is what the redline SAYS (${JSON.stringify(readerText(b0))})`);
  ok(untracked.doc.track !== true, 'tracking stays off when Word had it off');
  const tracked = await imp({ body, settings: '<w:trackRevisions/>' }, 'revisions, tracking on');
  ok(tracked.doc.track === true, 'settings.xml trackRevisions → doc.track');
  const off = await imp({ body, settings: '<w:trackRevisions w:val="false"/>' }, 'tracking explicitly off');
  ok(off.doc.track !== true, 'trackRevisions w:val="false" is off');
}

H('comments, replies, resolved');
{
  const { doc } = await imp({
    body:
      p(r('Section 4.2 ') + '<w:commentRangeStart w:id="0"/>' + r('liability cap') + '<w:commentRangeEnd w:id="0"/>' +
        '<w:r><w:commentReference w:id="0"/></w:r>' + r(' applies.')) +
      p(r('Point comment here.') + '<w:r><w:commentReference w:id="2"/></w:r>') +
      p('<w:commentRangeStart w:id="3"/>' + r('Spans') ) + p(r('two') + '<w:commentRangeEnd w:id="3"/>'),
    comments:
      `<w:comment w:id="0" w:author="Alex" w:date="2026-12-01T09:00:00Z"><w:p w14:paraId="AAA1"><w:r><w:t>Too low.</w:t></w:r></w:p></w:comment>` +
      `<w:comment w:id="1" w:author="Sam" w:date="2026-12-02T09:00:00Z"><w:p w14:paraId="AAA2"><w:r><w:t>Agreed, raise it.</w:t></w:r></w:p></w:comment>` +
      `<w:comment w:id="4" w:author="Alex" w:date="2026-12-03T09:00:00Z"><w:p w14:paraId="AAA4"><w:r><w:t>Done.</w:t></w:r></w:p></w:comment>` +
      `<w:comment w:id="2" w:author="Kim"><w:p w14:paraId="AAA3"><w:r><w:t>Point.</w:t></w:r></w:p></w:comment>` +
      `<w:comment w:id="3" w:author="Kim"><w:p><w:r><w:t>Across.</w:t></w:r></w:p></w:comment>`,
    commentsExt: `<w15:commentEx w15:paraId="AAA1" w15:done="1"/><w15:commentEx w15:paraId="AAA2" w15:paraIdParent="AAA1"/><w15:commentEx w15:paraId="AAA4" w15:paraIdParent="AAA2"/>`,
  }, 'comments');
  const threads = readThreads(doc);
  ok(threads.length === 3, `three threads: replies join their root (${threads.length})`);
  const main = threads.find(t => t.messages[0].text === 'Too low.')!;
  ok(!!main && main.quote === 'liability cap' && !main.orphan, `anchored to exactly the commented words (${main?.quote})`);
  ok(main?.messages.map(m => `${m.author}:${m.text}`).join('|') === 'Alex:Too low.|Sam:Agreed, raise it.|Alex:Done.', 'replies (and a reply to a reply) in order, with authors');
  ok(main?.resolved === true, 'w15:done → resolved');
  ok(main?.messages[0].at === '2026-12-01T09:00:00Z', 'the date comes across');
  const point = threads.find(t => t.messages[0].text === 'Point.')!;
  ok(point?.quote === 'Point comment here.' && !point.orphan, 'a comment with no range anchors to its paragraph');
  const span = threads.find(t => t.messages[0].text === 'Across.')!;
  ok(span?.quote === 'Spans' && !span.orphan, 'a comment across paragraphs anchors to the first');
}

H('footnotes and endnotes');
{
  const { doc, report } = await imp({
    body: p(r('Term') + '<w:r><w:footnoteReference w:id="1"/></w:r>' + r(' ends.') + '<w:r><w:endnoteReference w:id="1"/></w:r>'),
    footnotes: `<w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>` +
      `<w:footnote w:id="1"><w:p><w:r><w:t>See Schedule A.</w:t></w:r></w:p></w:footnote>`,
    rels: `<Relationship Id="rE" Type="${RT}/endnotes" Target="endnotes.xml"/>`,
    extra: { 'word/endnotes.xml': enc.encode(`<w:endnotes ${NSS}><w:endnote w:id="1"><w:p><w:r><w:t>An endnote.</w:t></w:r></w:p></w:endnote></w:endnotes>`) },
  }, 'notes');
  const b0 = doc.body[0];
  ok(b0.text === 'Term ends.' && b0.notes?.length === 2 && b0.notes[0].at === 4 && b0.notes[1].at === 10, `note anchors at their offsets (${JSON.stringify(b0.notes)})`);
  ok(doc.footnotes[b0.notes![0].id] === 'See Schedule A.' && doc.footnotes[b0.notes![1].id] === 'An endnote.', 'footnote and endnote text');
  ok(Object.keys(doc.footnotes).length === 2, 'separators are not notes');
  ok(report.includes('Endnotes were imported as footnotes.'), 'endnotes are reported');
}

H('tables');
{
  const tc = (t: string, pr = '') => `<w:tc>${pr ? `<w:tcPr>${pr}</w:tcPr>` : ''}${p(r(t))}</w:tc>`;
  const { doc, report } = await imp({ body:
    `<w:tbl><w:tblPr><w:tblLook w:firstRow="1"/></w:tblPr><w:tblGrid><w:gridCol/><w:gridCol/><w:gridCol/></w:tblGrid>` +
    `<w:tr>${tc('Item')}${tc('Qty')}${tc('Price')}</w:tr>` +
    `<w:tr>${tc('Widget', '<w:gridSpan w:val="2"/>')}${tc('$5')}</w:tr>` +
    `<w:tr>${tc('Short')}</w:tr>` +
    `<w:tr><w:tc>${p(r('two'))}${p(r('paras') + '<w:r><w:br/></w:r>' + r('broken'))}</w:tc>${tc('', '<w:vMerge/>')}${tc('x')}</w:tr>` +
    `</w:tbl>` +
    `<w:tbl><w:tr>${tc('Solo')}</w:tr></w:tbl>` + p(r('after'))
  }, 'tables');
  const cells = doc.body.filter(b => b.kind === 'cell');
  ok(cells.length === 12, `four rows × three columns, short rows padded (${cells.length})`);
  ok(cells.every(c => c.cell!.cols === 3 && c.cell!.table === cells[0].cell!.table), 'every cell of the table says cols 3 and the same table');
  ok(cells.slice(0, 3).every(c => c.cell!.head) && !cells[3].cell!.head, 'tblLook firstRow → header row');
  ok(cells.map(c => c.text).join('|') === 'Item|Qty|Price|Widget||$5|Short|||two paras broken||x', `cell texts (${cells.map(c => c.text).join('|')})`);
  ok(report.includes('Merged table cells were split back into a plain grid.'), 'merges are reported');
  ok(report.includes('Line breaks inside table cells became spaces.'), 'a line break in a cell is reported');
  ok(doc.body.some(b => b.kind === 'para' && b.text === 'Solo'), 'a one-cell table becomes its paragraph, never a 1-cell table claiming N columns');
}

H('line and page breaks');
{
  const { doc } = await imp({ styles: STYLES, numbering: NUMBERING, body:
    p(r('Acme Inc.') + '<w:r><w:br/></w:r>' + r('1 Main St') + '<w:r><w:cr/></w:r>' + r('Springfield'), '<w:jc w:val="center"/>') +
    p(r('Item one') + '<w:r><w:br/></w:r>' + r('continued'), '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr>') +
    p(r('before') + '<w:r><w:br w:type="page"/></w:r>' + r('after')) +
    p(r('next page'), '<w:pageBreakBefore/>') +
    p(r('trailing break') + '<w:r><w:br w:type="page"/></w:r>') + p(r('lands on a new page'))
  }, 'breaks');
  const t = doc.body.map(b => b.text);
  ok(t.slice(0, 3).join('|') === 'Acme Inc.|1 Main St|Springfield' && doc.body.slice(0, 3).every(b => b.kind === 'para' && b.align === 'center'),
     'a soft line break splits into blocks of the same kind and alignment');
  ok(doc.body[3].kind === 'ol' && doc.body[4].kind === 'ol' && doc.body[4].text === 'continued', 'in a list too, as items of the same list');
  const after = doc.body.find(b => b.text === 'after')!, before = doc.body.find(b => b.text === 'before')!;
  ok(after.breakBefore === true && !before.breakBefore, 'a page break mid-paragraph starts the next block on a new page');
  ok(doc.body.find(b => b.text === 'next page')?.breakBefore === true, 'pageBreakBefore');
  ok(doc.body.find(b => b.text === 'lands on a new page')?.breakBefore === true, 'a page break at the end of a paragraph moves the next one');
}

H('comment anchors survive a split');
{
  const { doc } = await imp({ body:
    p(r('first line') + '<w:r><w:br/></w:r>' + r('second ') + '<w:commentRangeStart w:id="0"/>' + r('target') + '<w:commentRangeEnd w:id="0"/>'),
    comments: `<w:comment w:id="0" w:author="A"><w:p><w:r><w:t>c</w:t></w:r></w:p></w:comment>`,
  }, 'split anchors');
  const th = readThreads(doc)[0];
  ok(th?.quote === 'target' && th.block === doc.body[1].id, `the anchor moved into the second block (${th?.quote})`);
}

H('pictures, page setup, metadata');
{
  const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
  const svg = enc.encode('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
  const drawing = (rid: string, cx: number) =>
    `<w:r><w:drawing><wp:inline><wp:extent cx="${cx}" cy="100"/><wp:docPr id="1" name="p" descr="A chart"/>` +
    `<a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="${rid}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  const { doc, report } = await imp({ body:
    p(drawing('I1', 9525 * 312)) + p(r('Text') + drawing('I1', 9525 * 50)) + p(drawing('I2', 9525)) +
    `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:bottom="1440" w:left="1440" w:right="1800"/></w:sectPr>`,
    rels: `<Relationship Id="I1" Type="${RT}/image" Target="media/image1.png"/><Relationship Id="I2" Type="${RT}/image" Target="media/evil.png"/>`,
    extra: { 'word/media/image1.png': png, 'word/media/evil.png': svg },
    core: '<dc:title>Master Services Agreement</dc:title><dc:creator>Jordan</dc:creator>',
  }, 'pictures');
  const imgs = doc.body.filter(b => b.kind === 'image');
  ok(imgs.length === 2 && imgs.every(b => b.image!.src.startsWith('data:image/png;base64,')), 'embedded PNGs become image blocks with data: URIs');
  ok(imgs[0].image!.alt === 'A chart', 'alt text from docPr descr');
  ok(imgs[0].image!.w === Math.min(1, Math.round(312 / (794 - 96 - 120) * 100) / 100), `width is a fraction of the measure (${imgs[0].image!.w})`);
  ok(report.includes('A picture in a format other than PNG, JPEG or GIF was left out.'), 'an SVG named .png is sniffed and refused');
  ok(doc.page.width === 794 && doc.page.height === 1123 && doc.page.marginLeft === 96 && doc.page.marginRight === 120, `A4 and asymmetric margins (${JSON.stringify(doc.page)})`);
  ok(doc.title === 'Master Services Agreement' && doc.meta?.author === 'Jordan', 'core.xml title and creator');
}

H('alignment default');
{
  const { doc } = await imp({ body: p(r('a'), '<w:jc w:val="both"/>') + p(r('bbbbbb'), '<w:jc w:val="both"/>') + p(r('c')) }, 'align');
  ok(doc.layout === undefined && doc.body[0].align === undefined && doc.body[2].align === 'left', 'the commonest alignment is the default; others are per block');
  const left = await imp({ body: p(r('one')) + p(r('two')) }, 'align left');
  ok(left.doc.layout?.align === 'left' && left.doc.body.every(b => b.align === undefined), 'a left-aligned Word document stays left-aligned');
}

H('fields, hidden text, alternate content');
{
  const { doc, report } = await imp({ body: p(
    r('Page ') + '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGE </w:instrText></w:r>' +
    '<w:r><w:fldChar w:fldCharType="separate"/></w:r>' + r('3') + '<w:r><w:fldChar w:fldCharType="end"/></w:r>' +
    r(' secret', '<w:vanish/>') +
    '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="w14">' + r(' choice') +
    '</mc:Choice><mc:Fallback>' + r(' fallback') + '</mc:Fallback></mc:AlternateContent>') }, 'fields');
  ok(doc.body[0].text === 'Page 3 fallback', `field code dropped, result kept, hidden text dropped, ONE alternate (${JSON.stringify(doc.body[0].text)})`);
  ok(report.includes('Hidden text was left out.') && report.some(l => l.startsWith('Word fields')), 'both reported');
}

H('hostile input');
{
  const refuses = async (bytes: Uint8Array, code: string | null, label: string) => {
    const t0 = Date.now();
    try {
      await importDocx(bytes);
      ok(code === null, `${label}: imported`);
    } catch (e) {
      ok(e instanceof DocxError && (code === null || e.code === code), `${label}: refused with ${e instanceof DocxError ? e.code : String(e)}`);
    }
    ok(Date.now() - t0 < 5000, `${label}: in bounded time`);
  };
  await refuses(enc.encode('not a zip at all'), 'zip', 'a text file');
  await refuses(new Uint8Array(0), 'zip', 'an empty file');
  await refuses(await writeZip([{ name: 'x.txt', data: enc.encode('x') }], { store: true }), 'nomain', 'a zip with no document');
  // a DOCTYPE with an entity bomb must never expand
  const bomb = '<?xml version="1.0"?><!DOCTYPE w:document [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]>' +
    `<w:document ${NSS}><w:body>${p(r('&b;'))}</w:body></w:document>`;
  await refuses(await writeZip([{ name: 'word/document.xml', data: enc.encode(bomb) }], { store: true }), 'xml', 'billion laughs');
  const xxe = '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]>' + `<w:document ${NSS}><w:body>${p(r('&e;'))}</w:body></w:document>`;
  await refuses(await writeZip([{ name: 'word/document.xml', data: enc.encode(xxe) }], { store: true }), 'xml', 'external entity');
  const deep = `<w:document ${NSS}><w:body>${'<w:sdt><w:sdtContent>'.repeat(50_000)}${'</w:sdtContent></w:sdt>'.repeat(50_000)}</w:body></w:document>`;
  await refuses(await writeZip([{ name: 'word/document.xml', data: enc.encode(deep) }], { store: true }), 'depth', 'nesting 100,000 deep');
  const badUtf = await writeZip([{ name: 'word/document.xml', data: Uint8Array.from([...enc.encode(`<w:document ${NSS}><w:body><w:p><w:r><w:t>ok`), 0xff, 0xfe, 0xc3, ...enc.encode('</w:t></w:r></w:p></w:body></w:document>')]) }], { store: true });
  await refuses(badUtf, null, 'invalid UTF-8');
  await refuses(await writeZip([{ name: 'word/document.xml', data: enc.encode(`<w:document ${NSS}><w:body><w:p>`) }], { store: true }), 'xml', 'truncated XML');
  await refuses(await writeZip([{ name: 'word/document.xml', data: enc.encode('<html><body>x</body></html>') }], { store: true }), 'notword', 'not WordprocessingML');
  // a zip that inflates hugely: readZip's per-entry ceiling refuses it mid-inflate
  const big = await writeZip([{ name: 'word/document.xml', data: new Uint8Array(70 * 1024 * 1024) }]);
  await refuses(big, 'zip', 'a 70 MB inflated part');
  // Hostile and odd archives, through the route the app uses. The limits are type's
  // (64 MB a part, 128 MB in all, 5,000 entries); the kernel's readZip holds them.
  // What it throws must arrive as one of type's own two sentences.
  {
    const MB = 1024 * 1024;
    const TOO_LARGE = 'This Word document is too large to open.', DAMAGED = 'This is not a Word document (.docx), or it is damaged.';
    const main = { name: 'word/document.xml', data: enc.encode(`<w:document ${NSS}><w:body>${p(r('honest text'))}</w:body></w:document>`) };
    const second = { name: 'word/b.xml', data: enc.encode('<b/>') };
    const dv = (z: Uint8Array) => new DataView(z.buffer, z.byteOffset, z.byteLength);
    const eocd = (z: Uint8Array) => { let e = z.length - 22; while (dv(z).getUint32(e, true) !== 0x06054b50) e--; return e; };
    /** where the n-th central-directory record starts */
    const cd = (z: Uint8Array, n: number) => {
      const v = dv(z); let at = v.getUint32(eocd(z) + 16, true);
      while (n--) at += 46 + v.getUint16(at + 28, true) + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
      return at;
    };
    const stored = () => writeZip([main, second], { store: true });
    const edit = async (z: Uint8Array | Promise<Uint8Array>, fn: (v: DataView, z: Uint8Array) => void) => { const b = await z; fn(dv(b), b); return b; };
    /** a two-part file whose first record gives its size in a ZIP64 field */
    const zip64 = async (size: bigint) => {
      const z = await stored(), c = cd(z, 0), at = c + 46 + dv(z).getUint16(c + 28, true), out = new Uint8Array(z.length + 12);
      out.set(z.subarray(0, at)); out.set(z.subarray(at), at + 12);
      const v = dv(out);
      v.setUint16(at, 1, true); v.setUint16(at + 2, 8, true); v.setBigUint64(at + 4, size, true);
      v.setUint32(c + 24, 0xffffffff, true); v.setUint16(c + 30, 12, true);
      v.setUint32(eocd(out) + 12, v.getUint32(eocd(out) + 12, true) + 12, true);
      return out;
    };
    const cases: Array<[string, () => Promise<Uint8Array>, 'opens' | 'size' | 'zip']> = [
      ['an honest two-part archive', stored, 'opens'],
      ['an honest ZIP64 archive', () => zip64(BigInt(main.data.length)), 'opens'],
      ['a ZIP64 claim of 2^52 bytes', () => zip64(2n ** 52n), 'size'],
      ['two entries sharing one stream', () => edit(stored(), (v, z) => v.setUint32(cd(z, 1) + 42, 0, true)), 'size'],
      ['an entry running into the next', () => edit(stored(), (v, z) => { const c = cd(z, 0), n = main.data.length + 20; v.setUint32(c + 20, n, true); v.setUint32(c + 24, n, true); }), 'size'],
      ['150 MB declared in 50 parts', () => writeZip([main, ...Array.from({ length: 50 }, (_, i) => ({ name: `word/media/x${i}.bin`, data: new Uint8Array(3 * MB) }))]), 'size'],
      ['5,001 entries', () => writeZip([main, ...Array.from({ length: 5000 }, (_, i) => ({ name: `e${i}`, data: new Uint8Array(0) }))], { store: true }), 'size'],
      ['one part of 70 MB', () => writeZip([main, { name: 'word/media/x.bin', data: new Uint8Array(70 * MB) }]), 'zip'],
      ['60 MB declared as 10 bytes', () => edit(writeZip([main, { name: 'word/media/x.bin', data: new Uint8Array(60 * MB) }]), (v, z) => v.setUint32(cd(z, 1) + 24, 10, true)), 'zip'],
      ['data past the end of the file', () => edit(stored(), (v, z) => { const c = cd(z, 1); v.setUint32(c + 20, 9999, true); v.setUint32(c + 24, 9999, true); }), 'zip'],
      ['an entry that starts past the end', () => edit(stored(), (v, z) => v.setUint32(cd(z, 1) + 42, 0x7fffffff, true)), 'zip'],
      ['a directory past the end', () => edit(stored(), (v, z) => v.setUint32(eocd(z) + 16, 0x7fffffff, true)), 'zip'],
      ['more entries claimed than listed', () => edit(stored(), (v, z) => v.setUint16(eocd(z) + 10, 9, true)), 'zip'],
      ['ZIP64 marks and no ZIP64 record', () => edit(stored(), (v, z) => v.setUint16(eocd(z) + 10, 0xffff, true)), 'zip'],
    ];
    for (const [label, make, want] of cases) {
      const z = await make(), t0 = Date.now();
      let got = '', said = '';
      try { got = (await importDocx(z)).doc.body[0].text === 'honest text' ? 'opens' : 'opened without its text'; }
      catch (e) { got = e instanceof DocxError ? e.code : `not a DocxError: ${e}`; said = (e as Error).message; }
      const ms = Date.now() - t0;
      ok(got === want && said === (want === 'opens' ? '' : want === 'size' ? TOO_LARGE : DAMAGED) && ms < 5000,
        `${label} (${Math.round(z.length / 1024)} KB): ${got}${said ? `, “${said}”` : ''}`);
    }
  }
  // a damaged secondary part is left out, not fatal
  const damaged = await docx({ body: p(r('still here')), styles: '<w:style><unclosed>' });
  const res = await importDocx(damaged);
  ok(res.doc.body[0].text === 'still here' && res.report.includes('A damaged part of the file could not be read and was left out.'), 'a damaged styles.xml is reported, the text still opens');
  // a prototype-shaped comment id and part name cannot pollute anything
  const proto = await imp({ body: p('<w:commentRangeStart w:id="__proto__"/>' + r('x') + '<w:commentRangeEnd w:id="__proto__"/>'),
    comments: '<w:comment w:id="__proto__" w:author="__proto__"><w:p><w:r><w:t>p</w:t></w:r></w:p></w:comment>' }, '__proto__ ids');
  ok(({} as Record<string, unknown>).author === undefined && readThreads(proto.doc).length === 1, 'a __proto__ comment id is just an id');
}

H('round trip through the convert lane\'s Word export');
{
  // convert/src/export-docx.ts is the writer bento.page/convert and the CLI
  // will use; what it writes, this must read back.
  let typeToDocx: ((s: string) => Promise<{ bytes: Uint8Array }>) | undefined;
  try { ({ typeToDocx } = await import('../convert/src/export-docx.ts')); } catch (e) { console.log(`  (export-docx not loadable here: ${(e as Error).message})`); }
  if (typeToDocx) {
    const src = {
      format: 'bento/type', version: 1, docId: 'd1', title: 'Round trip', page: { width: 816, height: 1056, marginX: 104, marginTop: 104, marginBottom: 104 },
      body: [
        { id: 'a', kind: 'h1', text: 'Heading' },
        { id: 'b', kind: 'para', text: 'Some bold and italic words.', marks: [{ t: 'b', from: 5, to: 9 }, { t: 'i', from: 14, to: 20 }] },
        { id: 'c', kind: 'ul', text: 'first' }, { id: 'd', kind: 'ul', text: 'nested', level: 1 },
        { id: 'e', kind: 'ol', text: 'numbered' },
        { id: 'f', kind: 'para', text: 'A link.', marks: [{ t: 'link', from: 2, to: 6, href: 'https://bento.page' }] },
      ],
      footnotes: {}, revisions: [], signatures: {},
    };
    const { bytes } = await typeToDocx(JSON.stringify(src));
    const { doc } = await importDocx(bytes);
    const txt = doc.body.map(b => `${b.kind}${b.level ?? ''}:${b.text}`).join('|');
    ok(txt === 'h1:Heading|para:Some bold and italic words.|ul1:nested'.replace('ul1:nested', 'ul:first|ul1:nested') + '|ol:numbered|para:A link.', `kinds and text come back (${txt})`);
    const b = doc.body[1];
    ok(b.marks?.some(m => m.t === 'b' && b.text.slice(m.from, m.to) === 'bold') && b.marks.some(m => m.t === 'i' && b.text.slice(m.from, m.to) === 'italic'), 'bold and italic come back');
    const l = doc.body[5].marks?.find(m => m.t === 'link');
    ok(l?.href === 'https://bento.page' && doc.body[5].text.slice(l.from, l.to) === 'link', 'the link comes back');
  }
}

H('the menu item registered itself');
{
  const { menuItems } = await import('../type/src/features.ts');
  await import('../type/src/docxwire.ts').catch(e => console.log(`  (docxwire needs a bundler for its .css: ${(e as Error).message.slice(0, 60)})`));
  const item = menuItems().find(m => m.id === 'docx-open');
  if (item) ok(typeof item.label === 'function', 'its label is read late, through t()');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
