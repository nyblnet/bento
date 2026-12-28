#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// FONT, SIZE, STRUCK OUT, AND WHERE THE TEXT STANDS (dash/src/fonts.ts): what of a font's name reaches the page, there and back
// through Excel, what an import says it leaves out, and two people at one cell.
//
//   node scripts/test-dash-fonts.ts
import { registerHooks } from 'node:module'
registerHooks({ load: (u: string, c: unknown, n: (u: string, c: unknown) => unknown) => (u.endsWith('.css') ? { format: 'module', source: 'export {}', shortCircuit: true } : n(u, c)) } as never)
const { faceCss, fitted, fontName, fontSize, fontsIn, heightFor, heightsOf, lineCss } = await import('../dash/src/fonts.ts')
const { appearanceCss } = await import('../dash/src/cellfmt.ts')
const { exportXlsx, importXlsx } = await import('../dash/src/xlsx.ts')
const { readZip, writeZip } = await import('../dash/src/zip.ts')
const { Store } = await import('../dash/src/store.ts')
const { DashSync } = await import('../dash/src/sync/crdt.ts')
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
let checks = 0, failures = 0
const eq = (got: unknown, want: unknown, m: string): void => { checks++; const flat = (v: unknown): string => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([m], [n]) => (m < n ? -1 : 1))) : x)) ?? '', [a, b] = [flat(got), flat(want)]; if (a !== b) { failures++; console.log(`  FAIL  ${m}\n        got  ${a}\n        want ${b}`) } else console.log(`  ok    ${m}`) }
const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const book = (cells: Any, more: Any = {}): Any => ({ format: 'bento/dash', version: 1, docId: 'd', title: 't', names: {}, modified: '2026-01-01T00:00:00Z', sheets: [{ id: 's', name: 'S', kind: 'canvas', cells, ...more }] })

console.log('a name is somebody else’s text')
{
  eq(faceCss({ font: 'Georgia', size: 22 }), ";font-family:'Georgia',serif;font-size:2em", 'in quotes, with the kind of letters it has, the size beside the usual 11')
  eq([faceCss({ font: 'Calibri' }), faceCss({ font: 'Courier New' }), faceCss({ font: 'ＭＳ ゴシック' })], [";font-family:'Calibri','Carlito',sans-serif", ";font-family:'Courier New','Liberation Mono',monospace", ";font-family:'ＭＳ ゴシック',sans-serif"], 'a twin of the same widths, where there is one')
  const bad = ["x';background:url(https://example.com/a)", 'x"onmouseover="alert(1)', 'a;b', 'url(x)', '@import', '</style>', 'a\\27', "O'Neil", 'expression(1)', '', ' ', 'x'.repeat(65), 'a\nb', 7, null, {}, ['Arial'], '--x', 'a,b', 'a&quot;b', 'a{b}']
  eq(bad.map((f) => appearanceCss({ font: f } as never)), bad.map(() => ''), 'whatever is no plain name is not drawn')
  eq([fontName("O'Neil"), fontName('a;b'), fontName('x'.repeat(65)), fontName(3)], ["O'Neil", 'a;b', null, null], '…and is kept for Excel if it can be a name')
  eq([1, 409, 10.5, 10.3, 0, 410, -5, 1e300, NaN, '18', null, {}].map(fontSize), [1, 409, 10.5, 10.5, null, null, null, null, null, null, null, null], 'sizes as Excel has them')
  eq(appearanceCss({ underline: true, strike: true, bold: true }), ';font-weight:600;text-decoration:underline line-through', 'underlined and struck out at once')
  eq(appearanceCss({ size: 40 } as never, 14), ';font-size:1.273em', 'no larger than the rows of a dataset hold')
  eq([heightFor({ size: 22 }, 1), heightFor({}, 1), heightFor({}, 3), heightFor({ size: 22 }, 2), heightFor({ size: 409 }, 90)], [40, 0, 63, 81, 800], 'how high a row has to be')
  eq(faceCss({ font: 'constructor' }), ";font-family:'constructor',sans-serif", 'a name that every object has')
  const s = { cells: { A1: { size: 22 }, B1: { size: 33 }, A2: { v: 'a\nb', wrap: true }, A3: { v: 'a\nb' }, A4: { size: 40 }, A5: { size: 40 }, A7: { size: 8 }, A8: { size: 40 } }, rows: { 4: 25 }, merges: [{ r0: 4, c0: 0, r1: 4, c1: 2 }, { r0: 7, c0: 0, r1: 8, c1: 0 }] } as never
  eq([[...fitted(s)], heightsOf(s).rows], [[[0, 60], [1, 45], [4, 73]], { 1: 60, 2: 45, 4: 25, 5: 73 }], 'the largest cell of a row counts, one merged over columns too; not one over several rows, and not where somebody has set a height')
  eq([lineCss({}, 20, 20), lineCss({}, 60, 20), lineCss({ valign: 'bottom' }, 60, 20), lineCss({ valign: 'nonsense' }, 60, 20), lineCss({ valign: 'bottom' }, 20, 20)], ['', ';line-height:59px', ';line-height:1.35;align-content:end;padding-top:2px;padding-bottom:2px', ';line-height:59px', ''], 'where it stands')
  eq(fontsIn([{ cells: { A1: { font: 'Zapfino' }, A2: { font: 'arial' }, A3: { font: 5 }, A4: null } }] as never).filter((f) => /arial|zap/i.test(f)), ['Arial', 'Zapfino'], 'the fonts of the workbook are in the list, once')
}

const enc = new TextEncoder(), dec = new TextDecoder()
const change = async (bytes: Uint8Array, by: Record<string, (x: string) => string>): Promise<Uint8Array> => writeZip([...await readZip(bytes)].map(([name, data]) => ({ name, data: by[name] ? enc.encode(by[name](dec.decode(data))) : data })))
const grid = async (bytes: Uint8Array): Promise<Any> => importXlsx(bytes, { layout: 'grid' } as never)
console.log('to Excel and back')
{
  const cells = { A1: { v: 'Title', font: 'Georgia', size: 18, strike: true, valign: 'top' }, A2: { v: 'x', size: 11 }, B2: { v: 1, font: "O'Neil & <Co>", valign: 'middle', wrap: true }, C2: { v: 'plain' }, D1: { v: 'low', valign: 'bottom' }, E1: { font: 7, size: 'big', valign: 3, strike: 'no', v: 'odd' } }
  const out = await exportXlsx(book(copy(cells), { rows: { 1: 40 } }), { store: true }), styles = dec.decode((await readZip(out.bytes)).get('xl/styles.xml')!)
  eq([/<font><strike\/><sz val="18"\/><name val="Georgia"\/><\/font>/.test(styles), /<name val="O'Neil &amp; &lt;Co&gt;"\/>|<name val="O&apos;Neil &amp; &lt;Co&gt;"\/>|<name val="O&#39;Neil &amp; &lt;Co&gt;"\/>/.test(styles), /vertical="center" wrapText="1"/.test(styles)], [true, true, true], 'Excel’s own words for it')
  const back = (await grid(out.bytes)).sheets[0]
  eq([back.cells.A1, back.cells.B2, back.cells.C2, back.cells.D1, back.rows], [{ strike: true, font: 'Georgia', size: 18, valign: 'top', v: 'Title' }, { font: "O'Neil & <Co>", valign: 'middle', wrap: true, v: 1 }, { v: 'plain' }, { v: 'low', valign: 'bottom' }, { 1: 40 }].map((x) => x), 'and back')
}
{
  // a workbook as Excel writes it: Arial 10 is its usual font, a title that made its row higher, colours of the theme …
  const out = await exportXlsx(book({ A1: { v: 'Title', bold: true }, B1: { v: 'side' }, A2: { v: 'a', italic: true }, A3: { v: 'b', underline: true }, A4: { v: 'c', border: 'b' } }), { store: true })
  const font = (more: string): string => `<font>${more}</font>`
  const bytes = await change(out.bytes, {
    'xl/styles.xml': (x) => x.replace(/<fonts.*<\/fonts>/s, `<fonts count="4">${font('<sz val="10"/><name val="Arial"/>')}${font('<b/><sz val="24"/><name val="Arial"/>')}${font('<i/><sz val="10"/><color theme="4"/><name val="Arial"/>')}${font('<sz val="10"/><color theme="1"/><name val="Tahoma"/>')}</fonts>`).replace(/style="thin"/g, 'style="double"').replace(/(<xf [^>]*fontId="3"[^>]*?)\/>/, '$1 applyAlignment="1"><alignment textRotation="45"/></xf>'),
    'xl/sharedStrings.xml': (x) => x.replace(/<t[^>]*>a<\/t>/, '<r><t>a</t></r><r><rPr><b/></rPr><t>b</t></r>'),
  })
  const got = await grid(bytes), s = got.sheets[0]
  eq([s.cells.A1, s.cells.A2.font, s.cells.A2.size, s.cells.A3.font], [{ bold: true, size: 24, v: 'Title', valign: 'bottom' }, undefined, undefined, 'Tahoma'], 'only what differs from the workbook’s usual font is said of a cell; a cell in a high row stands at the bottom, as in Excel')
  eq([s.rows ?? {}, heightsOf(s).rows, s.cells.B1.valign], [{}, { 1: 44 }, 'bottom'], 'a row that the file gives no height is as high as its letters, and that is not stored')
  const sheet = 'xl/worksheets/sheet1.xml', tall = async (attrs: string): Promise<Any> => (await grid(await change(bytes, { [sheet]: (x) => x.replace(/<row r="1"[^>]*>/, `<row r="1" ${attrs}>`) }))).sheets[0].rows ?? {}
  eq([await tall('ht="33"'), await tall('ht="60"'), await tall('ht="33" customHeight="1"')], [{}, { 1: 80 }, { 1: 44 }], 'a height that Excel found by itself is kept only where dash would find less; one that somebody has set is one')
  const again = dec.decode((await readZip((await exportXlsx(book(copy(s.cells)), { store: true })).bytes)).get(sheet)!)
  eq(/<row r="1" ht="33">/.test(again), true, '…and goes out as one that Excel may find anew')
  const said = got.findings.filter((f: Any) => f.code === 'look-dropped').map((f: Any) => f.message)
  eq([said.length, ['theme (1)', 'different (1)', 'indented text (1)', 'here (1)'].every((x) => said[0]?.includes(x))], [1, true], `what does not come along is said once: ${said[0]}`)
  eq((await grid(out.bytes)).findings.filter((f: Any) => f.code === 'look-dropped').length, 0, '…and nothing where nothing is lost')
}

console.log('two people at one cell')
{
  const person = (name: string, doc: Any): Any => { const sync = new DashSync(name) as Any, mine = copy(doc), out: Any[] = []; sync.adopt(mine); const store = new Store(mine) as Any; store.beforePatch((l: Any[]) => { out.push(...copy(sync.local(store.doc, l))); return l }, { undo: true }); return { store, sync, out } }
  const doc = book({ A1: { v: 'old', bold: true } }), a = person('a', doc), b = person('b', doc), cell = (p: Any): Any => p.store.doc.sheets[0].cells.A1
  a.store.commit({ op: 'setCanvasCells', sheet: 's', cells: { A1: { v: 'old', bold: true, font: 'Georgia', size: 20, strike: true, valign: 'top' } } }); b.store.commit({ op: 'setCanvasCells', sheet: 's', cells: { A1: { v: 'typed', bold: true } } })
  const [x, y] = [a.out.splice(0), b.out.splice(0)]; a.sync.apply(a.store.doc, y); b.sync.apply(b.store.doc, x)
  eq([cell(a), cell(b)], Array(2).fill({ bold: true, font: 'Georgia', size: 20, strike: true, v: 'typed', valign: 'top' }), 'one types while the other chooses a font: both stay, in both copies')
}
console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
