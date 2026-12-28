// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A Notion "Markdown & CSV" export → the shape the markdown importer reads.
//
// Bento's answer to lock-in is that leaving Notion costs one drag. The export
// is a folder (or a zip of one) that looks like this:
//
//     Home 0123…cdef.md               ← a page; its title is in its first `# `
//     Home 0123…cdef/                 ← that page's children
//       Notes 4567…89ab.md
//       Tasks 89ab…0123.csv           ← a database: one row per line
//       Tasks 89ab…0123_all.csv       ← …newer exports also write every row here
//       Tasks 89ab…0123/              ← one page per row, properties repeated
//         Write spec cdef…4567.md       as `Key: value` lines under the title
//       image.png
//
// and its pages link to each other by RELATIVE, %20-ENCODED path:
// `[Notes](Home%200123…cdef/Notes%204567…89ab.md)`.
//
// This module rewrites that, PURELY (no DOM, no files read — the node rig
// drives it), into what `planImport` already understands: the 32-hex id
// suffixes come off every name, a page and the folder of its children become
// one folder note (`Home/Home.md`, the Obsidian/Foam convention planImport
// knows), every link between pages becomes a `[[wikilink]]` on the page's NEW
// path, every image reference points at the image's new path, and each
// database gets a folder note of its own plus one note per row. The rows'
// property VALUES are handed back separately (`databases`), because a value
// is a typed `prop` block and typing them needs the whole column — that half
// is frontprops.ts.
//
// The same reading serves a plain CSV dropped on its own: it is a database
// with no row pages, and every row becomes a page.
//
// EVERYTHING HERE IS ATTACKER-CONTROLLED: file names, CSV, Markdown. Nothing
// is evaluated, names are only ever compared and re-spelled, the CSV reader
// is bounded, and every lookup table is a Map, so a column or a file called
// `__proto__` is a string like any other.

import type { SourceFile } from './markdown.ts'

/** ` 0123456789abcdef0123456789abcdef` — Notion's id, always 32 hex digits,
 *  always after one space, optionally followed by `_all` on a database CSV. */
const ID_SUFFIX = /\s+[0-9a-f]{32}(?=(_all)?(\.[A-Za-z0-9]{1,8})?$)/i
/** the top folder newer exports wrap everything in: `Export-<uuid>` */
const EXPORT_ROOT = /^Export-[0-9a-f-]{8,}$/i

export const MD_EXT = /\.(md|markdown|mdown|mkd)$/i
export const CSV_EXT = /\.csv$/i

/** Does this set of paths look like a Notion export? One id suffix is enough. */
export function isNotionExport(paths: string[]): boolean {
  return paths.some((p) => p.split('/').some((seg) => ID_SUFFIX.test(seg)))
}

/**
 * One file or folder name without Notion's id, and without the `_all` a
 * database's complete CSV carries. A name that is NOTHING but an id (an
 * untitled page in some exports) keeps it rather than becoming empty.
 */
export function stripNotionId(seg: string): string {
  const m = ID_SUFFIX.exec(seg)
  if (!m) return seg
  const head = seg.slice(0, m.index)
  const tail = seg.slice(m.index + m[0].length).replace(/^_all(?=\.|$)/i, '')
  return head.trim() ? head + tail : seg
}

// ---- CSV ----------------------------------------------------------------------

export const CSV_LIMITS = { rows: 20000, cols: 256, cell: 65536 }

/**
 * RFC 4180, which is what Notion writes: quoted fields, `""` for a quote,
 * newlines inside quotes, CRLF or LF, an optional UTF-8 BOM. Bounded on
 * every axis — a row past `rows`, a column past `cols` and a cell past `cell`
 * characters are dropped and COUNTED, so the report can say so. Rows that are
 * entirely empty (the trailing newline, a blank line) are not rows.
 */
export function parseCsv(text: string, limits = CSV_LIMITS): { rows: string[][]; dropped: number } {
  const s = text.replace(/^\uFEFF/, '')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  let dropped = 0
  let tooLong = false
  const endCell = () => {
    if (row.length < limits.cols) row.push(tooLong ? cell.slice(0, limits.cell) : cell)
    else dropped++
    cell = ''
    tooLong = false
  }
  const endRow = () => {
    endCell()
    if (row.some((c) => c !== '')) {
      if (rows.length < limits.rows + 1) rows.push(row)   // +1: the header
      else dropped++
    }
    row = []
  }
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') { cell += '"'; i++ } else quoted = false
      } else if (cell.length < limits.cell) cell += ch
      else tooLong = true
      continue
    }
    if (ch === '"' && cell === '') { quoted = true; continue }
    if (ch === ',') { endCell(); continue }
    if (ch === '\r') { if (s[i + 1] === '\n') i++; endRow(); continue }
    if (ch === '\n') { endRow(); continue }
    if (cell.length < limits.cell) cell += ch
    else tooLong = true
  }
  if (cell !== '' || row.length) endRow()
  return { rows, dropped }
}

// ---- the export, rewritten --------------------------------------------------

/** One database: where its page is and what each row holds. */
export interface DatabasePlan {
  /** the database page's note, a path planImport will make a page of */
  notePath: string
  title: string
  /** the CSV's header, title column included (it is column 0) */
  columns: string[]
  /** one entry per row: the row page's note path and its cells by column */
  rows: Array<{ notePath: string; cells: string[] }>
  /** rows past the CSV bounds */
  dropped: number
  /** the CSV the database came from, as it was named in the export */
  source: string
}

export interface NotionPlan {
  /** the notes to hand to planImport: renamed, rewritten, plus the folder
   *  notes and row notes this module made up */
  files: SourceFile[]
  databases: DatabasePlan[]
  /** an original media path → the path planImport's images will name */
  mediaPath: (original: string) => string
  /** a relation cell's reference (a path to a .md, or a notion.so url) → the
   *  note it names in this export, by the page id Notion puts in both */
  noteOfRef: (ref: string) => string | undefined
  /** was this a Notion export (ids stripped), or plain notes and CSVs */
  notion: boolean
  /** relative links between files, resolved to a page */
  linksRewritten: number
}

const dirOf = (p: string): string => p.slice(0, Math.max(0, p.lastIndexOf('/')))
const baseOf = (p: string): string => p.slice(p.lastIndexOf('/') + 1)
const extOf = (name: string): string => /\.[A-Za-z0-9]{1,8}$/.exec(name)?.[0] ?? ''

/** `dir` + a relative reference, `..` and `.` collapsed; null if it climbs out. */
function joinRel(dir: string, ref: string): string | null {
  const out = dir ? dir.split('/') : []
  for (const seg of ref.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') { if (!out.length) return null; out.pop() } else out.push(seg)
  }
  return out.join('/')
}

/**
 * The characters a path segment may not carry once it is a wikilink target:
 * `|` splits alias from target, `[` `]` end the link, `#` `^` start an anchor
 * (markdown.ts linkKey cuts there). Titles never come from these segments —
 * every note gets its title from its own `# ` line — so this changes no name
 * anybody sees.
 */
const safeSeg = (s: string): string => s.replace(/[|[\]#^]/g, ' ').replace(/\s+/g, ' ').trim() || 'Untitled'

/** A path, spelled for a Markdown image or link: every segment encoded,
 *  parentheses too (they end a Markdown link), so the importer's
 *  `decodeURI` gives back exactly this path. */
const encPath = (p: string): string =>
  '/' + p.split('/').map((s) => encodeURIComponent(s).replace(/\(/g, '%28').replace(/\)/g, '%29')).join('/')

/** A Markdown code span holding `s` exactly, whatever backticks it has. */
const codeSpan = (s: string): string => {
  const runs = s.match(/`+/g) ?? []
  const fence = '`'.repeat(Math.max(0, ...runs.map((r) => r.length)) + 1)
  return runs.length ? `${fence} ${s} ${fence}` : `${fence}${s}${fence}`
}

const decodeRef = (ref: string): string => {
  try { return decodeURIComponent(ref) } catch { return ref }
}

/** A row's title as Notion would have used it for the file name, compared
 *  loosely: case, spacing and the characters a file name cannot hold. */
const titleKey = (s: string): string => s.toLowerCase().replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim()

/** The first `# Title` of a note, or ''. Frontmatter is stepped over. */
function headingOf(text: string): string {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/, 400)
  let i = 0
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((l, k) => k > 0 && /^(---|\.\.\.)\s*$/.test(l))
    if (end > 0) i = end + 1
  }
  while (i < lines.length && !lines[i].trim()) i++
  const m = /^ {0,3}#\s+(.+?)\s*#*$/.exec(lines[i] ?? '')
  return m ? m[1].trim() : ''
}

/**
 * Take the `Key: value` lines Notion writes under a row page's title back out.
 *
 * They repeat the CSV, which is where the values are read from (typed, the
 * whole column at once); left in, every row page would say its status twice,
 * once as a field and once as a paragraph. ONLY lines whose key is one of
 * this database's columns, and only the unbroken run straight after the
 * title — a later "Note: …" in the body is prose.
 */
function stripPropertyLines(text: string, columns: Set<string>): string {
  const lines = text.split(/\r?\n/)
  let i = 0
  while (i < lines.length && !lines[i].trim()) i++
  if (!/^ {0,3}#\s/.test(lines[i] ?? '')) return text
  let j = i + 1
  while (j < lines.length && !lines[j].trim()) j++
  const start = j
  while (j < lines.length) {
    const m = /^([^:\n]{1,120}):(?:\s(.*))?$/.exec(lines[j])
    if (!m || !columns.has(m[1].trim().toLowerCase())) break
    j++
  }
  if (j === start) return text
  return [...lines.slice(0, start), ...lines.slice(j)].join('\n')
}

/**
 * Apply `fn` to the parts of a Markdown text that are prose: everything but
 * fenced code blocks and inline code spans, which are left byte for byte.
 */
export function mapOutsideCode(text: string, fn: (part: string) => string): string {
  const lines = text.split('\n')
  let fence: string | null = null
  for (let k = 0; k < lines.length; k++) {
    const line = lines[k]
    const f = /^\s*(`{3,}|~{3,})/.exec(line)
    if (f) {
      if (!fence) fence = f[1][0]
      else if (f[1][0] === fence) fence = null
      continue
    }
    if (fence) continue
    lines[k] = line.split(/(`+[^`]*`+)/).map((part, n) => (n % 2 ? part : fn(part))).join('')
  }
  return lines.join('\n')
}

/**
 * Rewrite one note's links and images.
 *
 * A link `[text](rel/path.md)` that names a note in this import becomes
 * `[[new/path|text]]`; one naming a database CSV goes to the database's page.
 * A Notion link to a page NOT in the export becomes `[[Its title|text]]` — a
 * wikilink that resolves against the space's own pages if it can, and is
 * reported and left as visible text if it cannot. Images get their new path.
 * Fenced code and inline code spans are left exactly as written.
 */
function rewriteLinks(
  text: string,
  dir: string,
  lookup: (orig: string) => { kind: 'note'; path: string } | { kind: 'media'; path: string } | undefined,
  notion: boolean,
  count: { n: number },
): string {
  // The destination may hold BALANCED parentheses — Notion leaves them
  // unencoded, so "Meeting (Q3)" is linked as `Meeting%20(Q3)%20<id>.md` and
  // its images as `Untitled%20(1).png` — or be wrapped in `<…>`. A pattern
  // that stopped at the first `)` cut those links in half and left the rest
  // of the path as text (CommonMark's own rule, one level deep).
  return mapOutsideCode(text, (part) => part.replace(
    /(!?)\[([^\]\n]*)\]\(\s*(?:<([^>\n]+)>|((?:[^()\s<>]|\([^()\s]*\))+))((?:\s+"[^"]*")?)\s*\)/g,
    (m: string, bang: string, label: string, angled: string | undefined, bare: string | undefined, title: string) => {
      const url = angled ?? bare ?? ''
      if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('#') || url.startsWith('/')) return m
      const ref = decodeRef(url.replace(/[?#].*$/, ''))
      const orig = joinRel(dir, ref)
      const hit = orig === null ? undefined : lookup(orig)
      if (hit?.kind === 'media') {
        // an image keeps its place under its new name; any other file is an
        // ATTACHMENT, which a space does not keep (the report lists it). Its
        // link would lead nowhere and, left as Markdown, read as raw
        // `[x](y)` punctuation in the prose — so it becomes its words and the
        // file's name, under the name it would have arrived as
        if (bang) return `![${label}](${encPath(hit.path)}${title})`
        const file = codeSpan(hit.path)
        const said = label.trim()
        return !said || said === baseOf(hit.path) ? file : `${label} (${file})`
      }
      if (bang) return m
      const target = hit?.kind === 'note' ? hit.path.replace(/\.[^.\/]+$/, '') : ''
      // a path a wikilink cannot spell (only possible outside a Notion
      // export, whose names this module re-spells) stays the link it was
      if (hit?.kind === 'note' && !/[|[\]#^]/.test(target)) {
        count.n++
        // ALWAYS with display text: the target is a whole path, and a bare
        // `[[Home/Notes]]` would show the path where the page's name belongs
        return `[[${target}|${label.replace(/\|/g, '/') || baseOf(target)}]]`
      }
      // a Notion page that is not in this export: its TITLE is still a name
      // the space may know, and otherwise it is reported rather than lost
      if (notion && MD_EXT.test(ref)) {
        const name = safeSeg(stripNotionId(baseOf(ref)).replace(MD_EXT, ''))
        const shown = label.replace(/\|/g, '/')
        return shown && shown !== name ? `[[${name}|${shown}]]` : `[[${name}]]`
      }
      return m
    }))
}

/**
 * The whole export → the notes planImport reads, the databases, and where
 * every media file ended up.
 *
 * `texts` are the .md and .csv files (read), `media` every other file's path.
 * Paths are `/`-separated and relative to the drop. Nothing is assumed about
 * ORDER: a file picker, a folder walk and a zip each hand files over in their
 * own, and every decision here is made against the sorted set so the same
 * export always plans the same way.
 */
export function planNotion(texts: SourceFile[], media: string[]): NotionPlan {
  const notion = isNotionExport([...texts.map((f) => f.path), ...media])
  const all = [...texts.map((f) => f.path), ...media].sort()

  // ---- 1. every original directory and file → its new name -----------------
  // A tree of the ORIGINAL paths; each directory's children are renamed
  // together so two siblings that only differed by id ("Untitled 01….md",
  // "Untitled 02….md") get "Untitled" and "Untitled (2)", and a page's note
  // and its folder of children — which share one original stem — get the SAME
  // new name.
  const dropRoot = (p: string): string => {
    const first = p.split('/')[0]
    return notion && p.includes('/') && EXPORT_ROOT.test(first) ? p.slice(first.length + 1) : p
  }
  const stemKey = (name: string, isDir: boolean): string => {
    if (isDir) return name
    if (MD_EXT.test(name)) return name.replace(MD_EXT, '')
    if (CSV_EXT.test(name)) return name.replace(CSV_EXT, '').replace(/_all$/i, '')
    return '\u0001' + name                       // a media file keeps its extension
  }
  const kids = new Map<string, Set<string>>()   // dir → child stem keys
  const add = (dir: string, key: string) => {
    let s = kids.get(dir)
    if (!s) kids.set(dir, (s = new Set()))
    s.add(key)
  }
  for (const raw of all) {
    const p = dropRoot(raw)
    const segs = p.split('/')
    for (let i = 0; i < segs.length; i++) {
      const dir = segs.slice(0, i).join('/')
      add(dir, stemKey(segs[i], i < segs.length - 1))
    }
  }
  /** (original dir, stem key) → new stem */
  const renamed = new Map<string, string>()
  for (const [dir, keys] of kids) {
    const taken = new Set<string>()
    for (const key of [...keys].sort()) {
      const isMedia = key.startsWith('\u0001')
      const name = isMedia ? key.slice(1) : key
      const ext = isMedia ? extOf(name) : ''
      const bare = isMedia ? name.slice(0, name.length - ext.length) : name
      // NOT A NOTION EXPORT: every name stays exactly as it was. A vault's
      // `[[C# notes]]` resolves by file name, so re-spelling one would cut
      // every link to it.
      if (!notion) { renamed.set(`${dir}\u0000${key}`, name); continue }
      let stem = safeSeg(stripNotionId(bare))
      for (let n = 2; taken.has((stem + ext).toLowerCase()); n++) stem = `${safeSeg(stripNotionId(bare))} (${n})`
      taken.add((stem + ext).toLowerCase())
      renamed.set(`${dir}\u0000${key}`, stem + ext)
    }
  }
  /** the new form of an original DIRECTORY path */
  const newDir = (dir: string): string => {
    if (!dir) return ''
    const segs = dir.split('/')
    return segs.map((s, i) => renamed.get(`${segs.slice(0, i).join('/')}\u0000${s}`) ?? safeSeg(s)).join('/')
  }

  // ---- 2. notes, folder notes and databases -----------------------------------
  const dirs = new Set<string>()
  for (const raw of all) {
    const p = dropRoot(raw)
    for (let d = dirOf(p); d; d = dirOf(d)) dirs.add(d)
  }
  /** original path (as given) → what it became */
  const noteAt = new Map<string, string>()      // lower-cased original → new note path
  const mediaAt = new Map<string, string>()     // lower-cased original → new media path
  const out: Array<{ orig: string; path: string; text: string }> = []
  const usedNotePaths = new Set<string>()
  const claim = (path: string): string => {
    let p = path
    for (let n = 2; usedNotePaths.has(p.toLowerCase()); n++) p = path.replace(/(\.md)$/i, ` (${n})$1`)
    usedNotePaths.add(p.toLowerCase())
    return p
  }

  const csvByStem = new Map<string, SourceFile>()   // original dir\0stem → the CSV to use
  for (const f of texts) {
    if (!CSV_EXT.test(f.path)) continue
    const p = dropRoot(f.path)
    const k = `${dirOf(p)}\u0000${stemKey(baseOf(p), false)}`
    // `_all` is every row; the plain one can be a filtered view of them
    const prev = csvByStem.get(k)
    if (!prev || /_all\.csv$/i.test(f.path)) csvByStem.set(k, f)
  }

  for (const f of texts) {
    if (!MD_EXT.test(f.path)) continue
    const p = dropRoot(f.path)
    const dir = dirOf(p)
    const key = stemKey(baseOf(p), false)
    const stem = renamed.get(`${dir}\u0000${key}`)!
    // A NOTE WITH A FOLDER OF ITS OWN is that folder's page.
    const own = dir ? `${dir}/${key}` : key
    const path = notion && dirs.has(own) ? `${newDir(own)}/${stem}.md` : `${newDir(dir) ? newDir(dir) + '/' : ''}${stem}.md`
    const at = claim(path)
    noteAt.set(f.path.toLowerCase(), at)
    out.push({ orig: f.path, path: at, text: f.text })
  }
  for (const m of media) {
    const p = dropRoot(m)
    const dir = dirOf(p)
    const name = renamed.get(`${dir}\u0000${stemKey(baseOf(p), false)}`)!
    mediaAt.set(m.toLowerCase(), `${newDir(dir) ? newDir(dir) + '/' : ''}${name}`)
  }

  const databases: DatabasePlan[] = []
  for (const [k, csv] of [...csvByStem].sort((a, b) => a[0].localeCompare(b[0]))) {
    const [dir, key] = k.split('\u0000')
    const own = dir ? `${dir}/${key}` : key
    const folder = newDir(own) || renamed.get(k)!
    const title = notion ? stripNotionId(key) : key
    // the database's page: a note of the same stem if the export has one
    // (planImport made it the folder note above), else one made up here
    const existing = out.find((o) => o.path.toLowerCase() === `${folder}/${baseOf(folder)}.md`.toLowerCase())
    let notePath: string
    if (existing) notePath = existing.path
    else {
      notePath = claim(`${folder}/${baseOf(folder)}.md`)
      out.push({ orig: '', path: notePath, text: `# ${title}\n` })
    }
    noteAt.set(csv.path.toLowerCase(), notePath)
    for (const sib of texts) {
      if (sib !== csv && CSV_EXT.test(sib.path) && `${dirOf(dropRoot(sib.path))}\u0000${stemKey(baseOf(dropRoot(sib.path)), false)}` === k) {
        noteAt.set(sib.path.toLowerCase(), notePath)
      }
    }

    const { rows, dropped } = parseCsv(csv.text)
    const columns = (rows[0] ?? []).map((c) => c.trim())
    const colSet = new Set(columns.map((c) => c.toLowerCase()))
    // the row pages that exist, by their title — the heading inside the note,
    // which is the row's title verbatim, before the file-name mangling
    const rowNotes = new Map<string, Array<{ orig: string; path: string; text: string }>>()
    for (const o of out) {
      if (!o.orig || o.path === notePath) continue
      // a row is a note in the database's folder — or the folder note of a
      // row that has pages of its own
      const d = dirOf(o.path)
      if (d !== folder && !(dirOf(d) === folder && baseOf(o.path) === `${baseOf(d)}.md`)) continue
      const t = titleKey(headingOf(o.text) || baseOf(o.path).replace(MD_EXT, ''))
      const list = rowNotes.get(t)
      if (list) list.push(o)
      else rowNotes.set(t, [o])
    }
    const dbRows: DatabasePlan['rows'] = []
    for (const r of rows.slice(1)) {
      const title = (r[0] ?? '').trim()
      const match = rowNotes.get(titleKey(title))?.shift()
      let rowPath: string
      if (match) {
        match.text = stripPropertyLines(match.text, colSet)
        rowPath = match.path
      } else {
        rowPath = claim(`${folder}/${safeSeg(title || 'Untitled')}.md`)
        out.push({ orig: '', path: rowPath, text: `# ${(title || 'Untitled').replace(/\n/g, ' ')}\n` })
      }
      dbRows.push({ notePath: rowPath, cells: r })
    }
    databases.push({ notePath, title, columns, rows: dbRows, dropped, source: csv.path })
  }

  // ---- 3. links and images, now that every new path is known -----------------
  const count = { n: 0 }
  const lookup = (orig: string) => {
    const key = orig.toLowerCase()
    const n = noteAt.get(key)
    if (n) return { kind: 'note' as const, path: n }
    const m = mediaAt.get(key)
    if (m) return { kind: 'media' as const, path: m }
    return undefined
  }
  const files: SourceFile[] = []
  for (const o of out) {
    let text = o.text
    if (o.orig) {
      // links are relative to where the note WAS, and resolve to originals
      text = rewriteLinks(text, dirOf(o.orig), lookup, notion, count)
      // every note says its own title, so nothing depends on a file name
      if (notion && !headingOf(text)) {
        text = `# ${stripNotionId(baseOf(o.orig)).replace(MD_EXT, '')}\n\n${text}`
      }
    }
    files.push({ path: o.path, text })
  }

  const byId = new Map<string, string>()
  for (const [orig, path] of noteAt) {
    const id = /([0-9a-f]{32})\.md$/.exec(orig)?.[1]
    if (id) byId.set(id, path)
  }
  return {
    files,
    databases,
    noteOfRef: (ref) => byId.get(/([0-9a-f]{32})(?:\.md)?(?:\?[^/]*)?$/.exec(decodeRef(ref).toLowerCase())?.[1] ?? ''),
    notion,
    linksRewritten: count.n,
    mediaPath: (original) => mediaAt.get(original.toLowerCase()) ?? original,
  }
}
