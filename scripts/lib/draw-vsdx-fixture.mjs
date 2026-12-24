// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Visio .vsdx files built by hand, for scripts/test-draw-vsdx.ts and section
// AI of scripts/test-draw-editor-browser.mjs. A .vsdx is a ZIP of XML parts;
// this writes the few parts a reader needs, in Visio's own layout and names,
// with stored or deflated entries.

import { crc32, deflateRawSync } from 'node:zlib'

/** A ZIP archive of `entries` ({ name, data, store?, lie? }). `lie` overrides
 *  the directory's uncompressed size, for the rigs' dishonest archives. */
export function zip(entries) {
  const locals = []
  const central = []
  let offset = 0
  for (const e of entries) {
    const raw = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data ?? '', 'utf8')
    const body = e.body ?? (e.store ? raw : deflateRawSync(raw))
    const name = Buffer.from(e.name, 'utf8')
    const method = e.store ? 0 : 8
    const usize = e.lie ?? raw.length
    const flags = e.flags ?? 0x0800
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0)
    head.writeUInt16LE(20, 4)
    head.writeUInt16LE(flags, 6)
    head.writeUInt16LE(method, 8)
    head.writeUInt32LE(crc32(raw), 14)
    head.writeUInt32LE(body.length, 18)
    head.writeUInt32LE(usize, 22)
    head.writeUInt16LE(name.length, 26)
    locals.push(head, name, body)
    const dir = Buffer.alloc(46)
    dir.writeUInt32LE(0x02014b50, 0)
    dir.writeUInt16LE(20, 4)
    dir.writeUInt16LE(20, 6)
    dir.writeUInt16LE(flags, 8)
    dir.writeUInt16LE(method, 10)
    dir.writeUInt32LE(crc32(raw), 16)
    dir.writeUInt32LE(body.length, 20)
    dir.writeUInt32LE(usize, 24)
    dir.writeUInt16LE(name.length, 28)
    dir.writeUInt32LE(offset, 42)
    central.push(dir, name)
    offset += 30 + name.length + body.length
  }
  const cd = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(cd.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cd, end])
}

export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const NS = 'xmlns="http://schemas.microsoft.com/office/visio/2012/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
const cellsXml = (cells = {}) => Object.entries(cells).map(([n, v]) => `<Cell N="${esc(n)}" V="${esc(v)}"/>`).join('')

/**
 * One <Shape>. `cells` are written as they are; `text` is raw XML inside
 * <Text> (so a rig can put fields and marks in it); `sections` is raw XML.
 */
export function shape({ id, master, masterShape, nameU, type, pinX = 1, pinY = 1, w = 1, h = 0.75, angle, cells = {}, text, sections = '', kids = '', noGeo = false }) {
  const a = [`ID="${id}"`]
  if (nameU) a.push(`NameU="${esc(nameU)}"`)
  if (type) a.push(`Type="${type}"`)
  if (master) a.push(`Master="${master}"`)
  if (masterShape) a.push(`MasterShape="${masterShape}"`)
  const base = { PinX: pinX, PinY: pinY, Width: w, Height: h, LocPinX: w / 2, LocPinY: h / 2, ...(angle !== undefined ? { Angle: angle } : {}), ...cells }
  // a box drawn with lines, as Visio writes one, unless the rig gives its own
  const geo = noGeo || master || type === 'Group' || sections.includes('"Geometry"') ? '' : '<Section N="Geometry" IX="0"><Row T="RelMoveTo" IX="1"><Cell N="X" V="0"/><Cell N="Y" V="0"/></Row><Row T="RelLineTo" IX="2"><Cell N="X" V="1"/><Cell N="Y" V="0"/></Row><Row T="RelLineTo" IX="3"><Cell N="X" V="1"/><Cell N="Y" V="1"/></Row><Row T="RelLineTo" IX="4"><Cell N="X" V="0"/><Cell N="Y" V="1"/></Row><Row T="RelLineTo" IX="5"><Cell N="X" V="0"/><Cell N="Y" V="0"/></Row></Section>'
  return `<Shape ${a.join(' ')}>${cellsXml(base)}${sections}${geo}${text !== undefined ? `<Text>${text}</Text>` : ''}${kids ? `<Shapes>${kids}</Shapes>` : ''}</Shape>`
}

/** A 1-D shape (a connector) from (bx, by) to (ex, ey), in inches, y up. */
export function line({ id, master, nameU, bx, by, ex, ey, cells = {}, text }) {
  const a = [`ID="${id}"`]
  if (nameU) a.push(`NameU="${esc(nameU)}"`)
  if (master) a.push(`Master="${master}"`)
  const c = { PinX: (bx + ex) / 2, PinY: (by + ey) / 2, Width: Math.hypot(ex - bx, ey - by), Height: 0, BeginX: bx, BeginY: by, EndX: ex, EndY: ey, ...cells }
  return `<Shape ${a.join(' ')} Type="Shape">${cellsXml(c)}${text !== undefined ? `<Text>${text}</Text>` : ''}</Shape>`
}

export const connect = (from, end, to, toCell = 'PinX') =>
  `<Connect FromSheet="${from}" FromCell="${end}" FromPart="${end === 'BeginX' ? 9 : 12}" ToSheet="${to}" ToCell="${toCell}" ToPart="3"/>`

/** Connection points: rows of (x, y) in inches from the shape's bottom left. */
export const connections = (pts) => `<Section N="Connection">${pts.map(([x, y], i) => `<Row IX="${i}"><Cell N="X" V="${x}"/><Cell N="Y" V="${y}"/></Row>`).join('')}</Section>`

/**
 * A whole .vsdx: { pages: [{ name, height?, width?, shapes, connects?, sheet?, background? }],
 * masters: [{ id, nameU, shapes }], extra: [zip entries], store? }.
 */
export function vsdx({ pages = [], masters = [], extra = [], store = false, noPageList = false } = {}) {
  const e = []
  const put = (name, data) => e.push({ name, data, store })
  put('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/visio/document.xml" ContentType="application/vnd.ms-visio.drawing.main+xml"/></Types>')
  put('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.microsoft.com/visio/2010/relationships/document" Target="visio/document.xml"/></Relationships>')
  put('visio/document.xml', `<?xml version="1.0" encoding="UTF-8"?><VisioDocument ${NS}><DocumentSettings/></VisioDocument>`)
  if (masters.length) {
    put('visio/masters/masters.xml', `<?xml version="1.0" encoding="UTF-8"?><Masters ${NS}>${masters.map((m, i) => `<Master ID="${m.id}" NameU="${esc(m.nameU)}" Name="${esc(m.nameU)}"><PageSheet/><Rel r:id="rId${i + 1}"/></Master>`).join('')}</Masters>`)
    put('visio/masters/_rels/masters.xml.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${masters.map((m, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.microsoft.com/visio/2010/relationships/master" Target="master${i + 1}.xml"/>`).join('')}</Relationships>`)
    masters.forEach((m, i) => put(`visio/masters/master${i + 1}.xml`, `<?xml version="1.0" encoding="UTF-8"?><MasterContents ${NS}><Shapes>${m.shapes}</Shapes></MasterContents>`))
  }
  if (!noPageList) {
    put('visio/pages/pages.xml', `<?xml version="1.0" encoding="UTF-8"?><Pages ${NS}>${pages.map((p, i) => `<Page ID="${i}" NameU="${esc(p.name)}" Name="${esc(p.name)}"${p.background ? ' Background="1"' : ''}><PageSheet>${cellsXml({ PageWidth: p.width ?? 8.5, PageHeight: p.height ?? 11, ...(p.sheet ?? {}) })}${p.sheetXml ?? ''}</PageSheet><Rel r:id="rId${i + 1}"/></Page>`).join('')}</Pages>`)
    put('visio/pages/_rels/pages.xml.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${pages.map((p, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.microsoft.com/visio/2010/relationships/page" Target="page${i + 1}.xml"/>`).join('')}</Relationships>`)
  }
  pages.forEach((p, i) => put(`visio/pages/page${i + 1}.xml`, `<?xml version="1.0" encoding="UTF-8"?><PageContents ${NS}><Shapes>${p.shapes}</Shapes>${p.connects ? `<Connects>${p.connects}</Connects>` : ''}</PageContents>`))
  return zip([...e, ...extra])
}

/** The flowchart the browser rig imports: three masters, five shapes, two glued connectors. */
export function flowchart() {
  return vsdx({
    masters: [
      { id: '2', nameU: 'Process', shapes: shape({ id: '5', w: 1, h: 0.75 }) },
      { id: '3', nameU: 'Decision', shapes: shape({ id: '5', w: 1, h: 0.75 }) },
      { id: '4', nameU: 'Dynamic connector', shapes: line({ id: '5', bx: 0, by: 0, ex: 1, ey: 0, cells: { EndArrow: 13 } }) },
    ],
    pages: [
      {
        name: 'Order flow',
        shapes: shape({ id: '1', master: '2', pinX: 2, pinY: 9, w: 1.5, h: 0.75, text: 'Take order' })
          + shape({ id: '2', master: '3', pinX: 2, pinY: 7, w: 1.5, h: 1, text: 'In stock?' })
          + shape({ id: '3', master: '2', pinX: 5, pinY: 7, w: 1.5, h: 0.75, text: '<cp IX="0"/>Ship &lt;now&gt; &amp; bill', cells: { FillForegnd: '#DAE8FC' } })
          + shape({ id: '6', type: 'Foreign', pinX: 6, pinY: 9, w: 1, h: 1 })
          + line({ id: '4', master: '4', bx: 2, by: 8.625, ex: 2, ey: 7.5 })
          + line({ id: '5', master: '4', bx: 2.75, by: 7, ex: 4.25, ey: 7, text: 'yes' }),
        connects: connect('4', 'BeginX', '1') + connect('4', 'EndX', '2') + connect('5', 'BeginX', '2') + connect('5', 'EndX', '3'),
      },
      { name: 'Notes', shapes: shape({ id: '1', pinX: 1, pinY: 1, w: 2, h: 0.5, text: 'Second page' }) },
    ],
    extra: [{ name: 'visio/media/image1.png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47]) }, { name: 'visio/theme/theme1.xml', data: '<a:theme xmlns:a="x"/>' }],
  })
}
