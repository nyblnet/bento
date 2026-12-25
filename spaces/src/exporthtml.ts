// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A PAGE AS A STANDALONE WEB PAGE — Save ▾ → "Export page as HTML…".
//
// One static .html file: the page (and, if asked, every page under it), its
// design as an inline stylesheet, its pictures as data: URIs out of the space's
// own assets, and its links to other exported pages turned into anchors inside
// the file. It is meant to be opened by anybody, printed, attached to a ticket,
// dropped on a static host — and it is NOT a space: no editor, no runtime, no
// document block. For a page that stays editable, "Export page as a space…".
//
// WHAT IT GUARANTEES, each one asserted by scripts/test-spaces-export.ts with a
// hostile document:
//
//   · NO SCRIPT, AT ALL. Not one <script> element and not one on* attribute,
//     because nothing here writes either — and a Content-Security-Policy meta
//     that forbids scripts as the second guard, so that if a future change ever
//     let one through, the browser would still refuse to run it.
//   · EVERY TEXT IS ESCAPED. The page's words reach this file as decoded text
//     (exportcommon.ts inlineSegs → marks.ts parseRuns) and are escaped on the
//     way out; attribute values are escaped for a double-quoted attribute. No
//     string from the document is ever concatenated into markup as markup.
//   · ONLY SAFE LINKS. An outward link is https:/http:/mailto: or it is words;
//     a `#p/` link becomes an anchor to the page in this file, or words when
//     that page did not come along. Element ids are minted here (p1, b3, n1-2),
//     never taken from the document.
//   · NO NETWORK. A picture is in the file or it is a line naming where it
//     would have come from; fonts are the system's or the space's own embedded
//     faces, as data: URIs. Opening the export makes no request.
//
// PURE, like todeck.ts: the drawings of charts, canvases and board-like views
// are made in the browser (exportimage.ts) and arrive in `figures`; without one
// such a block is written as the table of what it shows.

import { headerLength } from './fields.ts'
import { relCtx, type RelCtx } from './relations.ts'
import { trashedIds } from './trash.ts'
import { outlineOf } from './nav.ts'
import { shareOf } from './columns.ts'
import { texToTree, scanMath, sourceOf, type MathTree } from './mathtex.ts'
import { diagramSource } from './diagram/source.ts'
import type { Block, Page, SpacesDoc } from './model.ts'
import { linkCard } from './model.ts'
import { t } from './i18n.ts'
import { ICONS, type IconName } from './icons.ts'
import { TONE } from './blocks.ts'
import { tokenize } from './highlight.ts'
import { mediaPlayback } from './blocks.ts'
import { viewEmbed, anchorOf } from './embed.ts'
import { fieldByKey } from './fields.ts'
import { noteOf } from './footnotes.ts'
import {
  PLAIN, resolvePageDesign, fontStack, fontAssetUri, assetFamily, FONT_ROLES, FONT_STACKS,
  contrast, type Design,
} from './designs.ts'
import {
  exportPages, blockTree, inlineSegs, plainText, notesOnPage, pictureOf, remoteHost, viewTable, toBase64,
  inkOf, LIST_KIND, propText, workedOut, embedWhy,
  type BlockNode, type Seg, type PageNotes, type Picture, type ExportPage,
} from './exportcommon.ts'

export interface HtmlExportOpts {
  /** include every page nested under the root */
  subtree?: boolean
  /** drawings of figure blocks, by block id (exportimage.ts) */
  figures?: ReadonlyMap<string, Picture>
}

export interface HtmlExport {
  html: string
  pages: number
  /** pictures written into the file */
  pictures: number
  /** pictures left out because they live on the network */
  remote: number
}

// ---- escaping ---------------------------------------------------------------

/** Text content: `&`, `<`, `>` — and the C0 controls HTML has no business
 *  carrying (a parse error in every reader, and invisible in all of them). */
export const escText = (s: string): string =>
  s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
/** A double-quoted attribute value: text escaping plus `"`. */
export const escAttr = (s: string): string => escText(s).replace(/"/g, '&quot;')

const HEX = /^#[0-9a-f]{3,8}$/i
/** A colour from a resolved design is already validated; this is the second
 *  guard, because it lands inside a style attribute. */
const colour = (v: string, fallback: string): string => (HEX.test(v) ? v : fallback)
const numeric = (v: unknown, lo: number, hi: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback

// ---- the design, as variables -----------------------------------------------

/**
 * A page's design as custom properties on its <article>. Every value is one
 * designs.ts chose or validated (a hex colour, a clamped number, a font stack
 * from FONT_STACKS or a family name hashed from an asset key) and is checked
 * again here, because it is written into an attribute.
 */
function designVars(d: Design): string {
  const vars: string[] = []
  const L = d.light, D = d.dark
  const keys = ['paper', 'ink', 'muted', 'rule', 'soft', 'accent', 'accentInk', 'toneNote', 'toneTip', 'toneImportant', 'toneWarning', 'toneCaution'] as const
  for (const k of keys) {
    const name = k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())
    vars.push(`--l-${name}:${colour(L[k], PLAIN.light[k])}`, `--d-${name}:${colour(D[k], PLAIN.dark[k])}`)
  }
  // the mark: the accent where it reads as one on this paper, else its ink twin
  vars.push(`--l-mark:${contrast(L.accent, L.paper) >= 3 ? colour(L.accent, '#f7a600') : colour(L.accentInk, '#7a5200')}`)
  vars.push(`--d-mark:${contrast(D.accent, D.paper) >= 3 ? colour(D.accent, '#f7a600') : colour(D.accentInk, '#f0b74e')}`)
  for (const role of FONT_ROLES) {
    const stack = fontStack(d.fonts[role], role)
    // a stack is one of ours, or `'bento-face-<hash>', <one of ours>`
    if (/^[\w\s,'.-]+$/.test(stack)) vars.push(`--f-${role}:${stack}`)
  }
  const P = d.props
  vars.push(
    `--size:${numeric(P.size, 0.85, 1.25, 1)}`,
    `--leading:${numeric(P.leading, 1.3, 2, 1.65)}`,
    `--title-size:${numeric(P.titleSize, 1.4, 4, 2.06)}em`,
    `--title-weight:${Math.round(numeric(P.titleWeight, 300, 900, 700))}`,
    `--title-tracking:${numeric(P.titleTracking, -0.06, 0.04, -0.02)}em`,
    `--title-leading:${numeric(P.titleLeading, 0.85, 1.4, 1.18)}`,
    `--head-weight:${Math.round(numeric(P.headWeight, 300, 900, 700))}`,
    `--radius:${numeric(P.radius, 0, 24, 10)}px`,
    `--rule-w:${numeric(P.rule, 1, 4, 1)}px`,
    `--head-style:${P.headStyle === 'italic' ? 'italic' : 'normal'}`,
    `--head-case:${P.headCase === 'upper' ? 'uppercase' : 'none'}`,
  )
  return vars.join(';')
}

/** The space's embedded faces the exported pages use, as @font-face rules. */
function fontFaces(doc: SpacesDoc, designs: Design[]): string {
  const out: string[] = []
  const seen = new Set<string>()
  for (const d of designs) {
    for (const role of FONT_ROLES) {
      const ref = d.fonts[role]
      if (Object.hasOwn(FONT_STACKS, ref)) continue
      const uri = fontAssetUri(doc, ref)
      const family = assetFamily(ref)
      // base64 and nothing else: this lands inside url("…") in a stylesheet,
      // where a quote, a bracket or a newline would end the value
      if (!uri || seen.has(family) || !/^data:[a-z0-9.+/-]+;base64,[A-Za-z0-9+/=]+$/i.test(uri)) continue
      seen.add(family)
      out.push(`@font-face{font-family:'${family}';src:url("${uri}");font-display:swap}`)
    }
  }
  return out.join('\n')
}

// A DRAWING KEEPS ITS OWN SIZE ON SCREEN and scrolls sideways when it is wider
// than the column, as the board does in the app: a six-lane board fitted into a
// 1040px column had its card titles at seven pixels. On paper it is fitted to
// the page, because paper does not scroll.
const SHEET = `
*{box-sizing:border-box}
body{--paper:var(--l-paper);--ink:var(--l-ink);--muted:var(--l-muted);--rule:var(--l-rule);--soft:var(--l-soft);--accent:var(--l-accent);--accent-ink:var(--l-accent-ink);--mark:var(--l-mark);--tone-note:var(--l-tone-note);--tone-tip:var(--l-tone-tip);--tone-important:var(--l-tone-important);--tone-warning:var(--l-tone-warning);--tone-caution:var(--l-tone-caution);
--c-str:#1c6b4b;--c-key:#6b3fa0;--c-lit:#0d6382;--c-prop:#1c4fb5;
margin:0;background:var(--paper);color:var(--ink);font-family:var(--f-body);font-size:calc(17px * var(--size));line-height:var(--leading);-webkit-text-size-adjust:100%;text-rendering:optimizeLegibility;-webkit-font-smoothing:antialiased}
.page{--paper:var(--l-paper);--ink:var(--l-ink);--muted:var(--l-muted);--rule:var(--l-rule);--soft:var(--l-soft);--accent:var(--l-accent);--accent-ink:var(--l-accent-ink);--mark:var(--l-mark);--tone-note:var(--l-tone-note);--tone-tip:var(--l-tone-tip);--tone-important:var(--l-tone-important);--tone-warning:var(--l-tone-warning);--tone-caution:var(--l-tone-caution);
background:var(--paper);color:var(--ink);font-family:var(--f-body);font-size:calc(17px * var(--size));line-height:var(--leading);max-width:var(--measure);margin:0 auto;padding:56px 28px 72px}
@media screen and (prefers-color-scheme:dark){
body,.page{--paper:var(--d-paper);--ink:var(--d-ink);--muted:var(--d-muted);--rule:var(--d-rule);--soft:var(--d-soft);--accent:var(--d-accent);--accent-ink:var(--d-accent-ink);--mark:var(--d-mark);--tone-note:var(--d-tone-note);--tone-tip:var(--d-tone-tip);--tone-important:var(--d-tone-important);--tone-warning:var(--d-tone-warning);--tone-caution:var(--d-tone-caution);--c-str:#7fd1a8;--c-key:#c7a2f2;--c-lit:#7cc6e4;--c-prop:#8fb4f7}
:root{color-scheme:dark}
.fig img.drawn{border-radius:var(--radius)}}
.page+.page{border-top:1px solid var(--rule)}
.toc{max-width:var(--measure);margin:0 auto;padding:48px 28px 8px;font-size:15px}
.toc h2{font-family:var(--f-label);font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin:0 0 10px}
.toc ol{list-style:none;margin:0;padding:0}
.toc li{margin:3px 0}
.toc a{color:var(--ink);text-decoration:none;border-bottom:1px solid var(--rule)}
.cover{display:block;width:100%;height:220px;object-fit:cover;border-radius:var(--radius);margin:0 0 24px}
.icon{display:inline-flex;align-items:center;justify-content:center;width:52px;height:52px;border-radius:12px;background:var(--soft);font-size:30px;line-height:1;margin:0 0 12px}
.icon svg{width:28px;height:28px}
.crumb{font-size:13px;color:var(--muted);margin:0 0 6px}
h1.title{font-family:var(--f-display);font-size:var(--title-size);line-height:var(--title-leading);font-weight:var(--title-weight);letter-spacing:var(--title-tracking);margin:0 0 18px}
h1,h2,h3{font-family:var(--f-display);font-weight:var(--head-weight);font-style:var(--head-style);text-transform:var(--head-case);line-height:1.3;break-after:avoid}
h1{font-size:1.56em;margin:1.3em 0 .3em;letter-spacing:-.01em}
h2{font-size:1.25em;margin:1.2em 0 .3em}
h3{font-size:1.03em;margin:1em 0 .2em}
p{margin:.35em 0}
a{color:inherit;text-decoration:underline;text-decoration-color:var(--accent);text-underline-offset:.18em}
.dead{color:var(--muted);text-decoration:line-through}
ul,ol{margin:.3em 0;padding-inline-start:1.5em}
li{margin:.15em 0}
li>ul,li>ol{margin:.1em 0}
ul.todo{list-style:none;padding-inline-start:.2em}
ul.todo>li{display:flex;gap:.5em;align-items:baseline}
ul.todo>li>.box{flex:0 0 auto;color:var(--mark);font-size:1.05em}
ul.todo>li>.body{flex:1 1 auto;min-width:0}
ul.todo>li.done>.body>.text{text-decoration:line-through;color:var(--muted)}
blockquote{margin:.7em 0;padding:.1em 0 .1em 15px;border-inline-start:3px solid var(--rule);color:var(--ink)}
pre{margin:.6em 0;padding:12px 14px;font-size:13px;line-height:1.6;background:var(--soft);border:1px solid var(--rule);border-radius:var(--radius);overflow-x:auto;white-space:pre-wrap;word-break:break-word}
pre code{font:13px/1.6 var(--f-mono)}
code{font-family:var(--f-mono);font-size:.9em}
:not(pre)>code{background:var(--soft);border:1px solid var(--rule);border-radius:5px;padding:.08em .3em}
.lang{display:block;font:600 11px/1 var(--f-label);letter-spacing:.06em;text-transform:uppercase;color:var(--muted);margin:0 0 8px}
.t-c{color:var(--muted);font-style:italic}.t-s{color:var(--c-str)}.t-n{color:var(--accent-ink)}.t-k{color:var(--c-key)}.t-l{color:var(--c-lit)}.t-p{color:var(--c-prop)}
mark{background:color-mix(in srgb,var(--accent) 30%,transparent);color:inherit;border-radius:3px;padding:0 .08em}
sup.fn a{text-decoration:none;color:var(--accent-ink);font-weight:600;padding:0 .1em}
hr{border:0;border-top:var(--rule-w) solid var(--rule);margin:1.4em 0}
.callout{--tone:var(--muted);margin:.8em 0;padding:9px 14px 10px;border:1px solid var(--tone);border-inline-start-width:4px;border-radius:var(--radius);background:color-mix(in srgb,var(--tone) 13%,var(--paper));break-inside:avoid}
.callout.note{--tone:var(--tone-note)}.callout.tip{--tone:var(--tone-tip)}.callout.important{--tone:var(--tone-important)}.callout.warning{--tone:var(--tone-warning)}.callout.caution{--tone:var(--tone-caution)}
.callout>.label{display:flex;align-items:center;gap:6px;margin:0 0 2px;font:700 12.5px/1.4 var(--f-label);letter-spacing:.02em;color:color-mix(in srgb,var(--tone) 50%,var(--ink))}
.callout>.label svg{width:15px;height:15px}
details{margin:.4em 0}
summary{cursor:pointer}
details>.body{padding-inline-start:1.4em}
.table{overflow-x:auto;margin:.8em 0}
table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:.94em;line-height:1.5}
th,td{border:1px solid var(--rule);padding:6px 10px;text-align:start;vertical-align:top;word-break:break-word}
th{background:var(--soft);font-family:var(--f-label);font-weight:600}
.view>.caption,.figtitle{font:700 .95em/1.4 var(--f-label);margin:.9em 0 .4em;display:flex;gap:.5em;align-items:baseline}
.view>.caption .count{font-weight:500;color:var(--muted);font-size:.9em}
.fig{margin:1em 0;break-inside:avoid;overflow-x:auto}
.fig img,figure img{display:block;max-width:100%;height:auto;border-radius:calc(var(--radius) * .8)}
.fig img.drawn{max-width:none}
figure{margin:1em 0;break-inside:avoid}
figcaption{font-size:.86em;color:var(--muted);margin-top:6px}
.missing{display:block;padding:12px 14px;border:1px dashed var(--rule);border-radius:var(--radius);color:var(--muted);font-size:.9em}
.card{display:flex;flex-direction:column;gap:2px;margin:.6em 0;padding:12px 14px;border:1px solid var(--rule);border-radius:var(--radius);text-decoration:none;color:var(--ink);break-inside:avoid}
.card .t{font-weight:600}.card .d{color:var(--muted);font-size:.92em}.card .s{color:var(--muted);font-size:.82em}
a.card:hover{border-color:var(--accent)}
.pagelink{display:inline-flex;align-items:center;gap:.4em;padding:4px 10px;margin:.3em 0;border:1px solid var(--rule);border-radius:999px;text-decoration:none;font-weight:500}
.prop{display:flex;gap:.8em;margin:.15em 0;font-size:.94em}
.prop .k{color:var(--muted);min-width:7em}
.cols{display:flex;gap:28px;align-items:flex-start;margin:.4em 0}
.col{flex:1 1 0;min-width:0}.col>:first-child{margin-top:0}
.math{margin:.9em 0;overflow-x:auto;overflow-y:hidden;text-align:center}
.contents{list-style:none;padding:0;margin:.8em 0}.contents li{margin:.15em 0}.contents .l2{padding-inline-start:1.2em}.contents .l3{padding-inline-start:2.4em}
.embed{margin:.8em 0;padding:4px 0 4px 14px;border-inline-start:2px solid var(--accent)}
.embed>.src{font-size:.82em;color:var(--muted);margin:0 0 4px}
.notes{margin-top:2.4em;padding-top:.8em;border-top:1px solid var(--rule);font-size:.88em;color:var(--muted)}
.notes ol{padding-inline-start:1.4em}
.notes a.back{text-decoration:none;margin-inline-start:.3em}
.foot{max-width:var(--measure);margin:0 auto;padding:0 28px 40px;font-size:12px;color:var(--muted)}
@media (max-width:600px){.cols{flex-direction:column;gap:0}.col{width:100%}.page{padding:32px 18px 48px}.cover{height:150px}}
@media print{
@page{margin:18mm 16mm}
body,.page{background:#fff}
.page{max-width:none;padding:0}
.page+.page{border:0;break-before:page}
.toc{padding:0 0 12mm;max-width:none;break-after:page}
.foot{display:none}
a{text-decoration-color:currentColor}
pre,table,figure,.fig,.callout,.card{break-inside:avoid}
.fig{overflow:visible}
.fig img.drawn{max-width:100%}
}`

// ---- the writer ---------------------------------------------------------------

interface Ctx {
  doc: SpacesDoc
  figures: ReadonlyMap<string, Picture>
  /** page id → its anchor in this file */
  pageAnchor: Map<string, string>
  /** block id → its anchor (only blocks a link in the export points at) */
  blockAnchor: Map<string, string>
  pictures: number
  remote: number
  /** the page being written: footnote numbering and id scope */
  notes?: PageNotes
  scope: string
  /** footnote labels whose back-reference id has been written on this page */
  refsDone: Set<number>
  chain: string[]
  rel: RelCtx
  trash: ReadonlySet<string>
}

const dataUri = (p: Picture): string => `data:${p.mime};base64,${toBase64(p.bytes)}`

/** The href attribute for a segment's link, or '' when it is not one here. */
function hrefFor(s: Seg, c: Ctx): string {
  if (s.href) return s.href
  if (s.page) {
    if (s.block && c.blockAnchor.has(s.block)) return '#' + c.blockAnchor.get(s.block)!
    if (c.pageAnchor.has(s.page)) return '#' + c.pageAnchor.get(s.page)!
  }
  return ''
}

/**
 * A formula as MathML, from the CHECKED tree (mathtex.ts): the tags and
 * attribute names are ones its allowlist admitted, the values escaped here.
 */
function mathHtml(n: MathTree | string): string {
  if (typeof n === 'string') return escText(n)
  const ns = n.tag === 'svg' ? ' xmlns="http://www.w3.org/2000/svg"' : ''
  return `<${n.tag}${ns}${n.attrs.map(([k, v]) => ` ${k}="${escAttr(v)}"`).join('')}>${n.kids.map(mathHtml).join('')}</${n.tag}>`
}

/** Text with its `$…$` drawn; one that cannot be drawn stays as it was typed. */
function words(text: string): string {
  let out = ''
  let at = 0
  for (const hit of text.includes('$') ? scanMath(text) : []) {
    const r = texToTree(hit.src, hit.display)
    if (!r.ok) continue
    out += escText(text.slice(at, hit.at)) + mathHtml(r.tree)
    at = hit.end
  }
  return out + escText(text.slice(at))
}

/** Inline segments → html. The text is escaped; the tags are ours. */
function inline(segs: Seg[], c: Ctx): string {
  let out = ''
  for (const s of segs) {
    if (s.note !== undefined) {
      const first = !c.refsDone.has(s.note)
      c.refsDone.add(s.note)
      out += `<sup class="fn"${first ? ` id="r-${c.scope}-${s.note}"` : ''}><a href="#n-${c.scope}-${s.note}">${s.note}</a></sup>`
      continue
    }
    if (s.br) { out += '<br>'; continue }
    let h = s.code ? escText(s.text) : words(s.text)
    if (s.code) h = `<code>${h}</code>`
    if (s.sup) h = `<sup>${h}</sup>`
    if (s.sub) h = `<sub>${h}</sub>`
    if (s.s) h = `<s>${h}</s>`
    if (s.u) h = `<u>${h}</u>`
    if (s.em) h = `<em>${h}</em>`
    if (s.strong) h = `<strong>${h}</strong>`
    const ink = inkOf(s.ink)
    if (ink) h = `<span style="color:${ink}">${h}</span>`
    if (s.mark !== undefined) {
      const bg = inkOf(s.mark)
      h = bg ? `<mark style="background:color-mix(in srgb,${bg} 22%,transparent)">${h}</mark>` : `<mark>${h}</mark>`
    }
    if (s.href || s.page) {
      const href = hrefFor(s, c)
      if (href) {
        const outward = !href.startsWith('#')
        h = `<a href="${escAttr(href)}"${outward ? ' rel="noopener noreferrer"' : ''}>${h}</a>`
      }
    }
    out += h
  }
  return out
}

const inl = (html: unknown, c: Ctx): string => inline(inlineSegs(html, c.notes), c)

/** An icon: a name from the set is OUR markup; anything else is text. */
function iconHtml(icon: unknown): string {
  const s = typeof icon === 'string' ? icon : ''
  if (!s) return ''
  if (Object.hasOwn(ICONS, s)) return ICONS[s as IconName]
  return escText([...s].slice(0, 4).join(''))
}

function toneWord(tone: string): string {
  switch (tone) {
    case 'note': return t('Note')
    case 'tip': return t('Tip')
    case 'important': return t('Important')
    case 'warning': return t('Warning')
    case 'caution': return t('Caution')
    default: return tone
  }
}

const propHtml = (label: string, v: string, id = ''): string =>
  `<div class="prop"${id}><span class="k">${escText(label)}</span><span class="v">${escText(v)}</span></div>`

/** An id attribute for a block some link in the export points at. */
const idOf = (b: Block, c: Ctx): string => (c.blockAnchor.has(b.id) ? ` id="${c.blockAnchor.get(b.id)}"` : '')

function picture(p: Picture, alt: string, widthPct: unknown, cls = ''): string {
  const w = typeof widthPct === 'number' && Number.isFinite(widthPct) ? Math.max(10, Math.min(100, widthPct)) : 0
  const size = p.w && p.h ? ` width="${Math.round(p.w)}" height="${Math.round(p.h)}"` : ''
  const style = w ? ` style="width:${w}%"` : ''
  return `<img${cls ? ` class="${cls}"` : ''} src="${dataUri(p)}" alt="${escAttr(alt)}"${size}${style}>`
}

function tableHtml(rows: string[][], header: boolean, align: string[], cells: (v: string) => string): string {
  const al = (i: number) => (align[i] === 'left' || align[i] === 'center' || align[i] === 'right' ? ` style="text-align:${align[i]}"` : '')
  let h = '<div class="table"><table>'
  rows.forEach((r, i) => {
    const tag = header && i === 0 ? 'th' : 'td'
    if (header && i === 0) h += '<thead>'
    if (header ? i === 1 : i === 0) h += '<tbody>'
    h += '<tr>' + r.map((v, j) => `<${tag}${al(j)}>${cells(v)}</${tag}>`).join('') + '</tr>'
    if (header && i === 0) h += '</thead>'
  })
  if (rows.length > (header ? 1 : 0)) h += '</tbody>'
  return h + '</table></div>'
}

/** One block (and its children). */
function block(n: BlockNode, c: Ctx): string {
  const b = n.b
  const kids = () => nodes(n.kids, c)
  const id = idOf(b, c)
  switch (b.type) {
    case 'p': return `<p${id}>${inl(b.html, c)}</p>${kids()}`
    case 'h1': case 'h2': case 'h3': return `<${b.type}${id}>${inl(b.html, c)}</${b.type}>${kids()}`
    case 'quote': return `<blockquote${id}><p>${inl(b.html, c)}</p>${kids()}</blockquote>`
    case 'divider': return `<hr${id}>`
    case 'code': {
      const text = plainText(b.html)
      let body = ''
      let at = 0
      for (const tok of tokenize(text, b.lang)) {
        if (tok.a > at) body += escText(text.slice(at, tok.a))
        const part = escText(text.slice(tok.a, tok.b))
        body += tok.k ? `<span class="t-${tok.k}">${part}</span>` : part
        at = tok.b
      }
      if (at < text.length) body += escText(text.slice(at))
      const lang = typeof b.lang === 'string' && b.lang ? `<span class="lang">${escText(b.lang.slice(0, 24))}</span>` : ''
      return `<pre${id}>${lang}<code>${body}</code></pre>`
    }
    case 'callout': {
      const raw = typeof b.tone === 'string' ? b.tone : 'note'
      const known = TONE.has(raw) ? raw : 'note'
      const mark = b.icon ? iconHtml(b.icon) : ICONS[(TONE.get(known) ?? TONE.get('note')!).icon]
      return `<aside class="callout ${known}"${id}><p class="label">${mark}<span>${escText(toneWord(raw))}</span></p>`
        + (plainText(b.html).trim() ? `<p>${inl(b.html, c)}</p>` : '') + kids() + '</aside>'
    }
    case 'toggle':
      // OPEN, as print draws it: a static file is read, not operated, and a
      // closed fold on paper is content the reader never gets
      return `<details open${id}><summary>${inl(b.html, c)}</summary><div class="body">${kids()}</div></details>`
    case 'table': {
      const rows = Array.isArray(b.rows) ? (b.rows as unknown[]).filter(Array.isArray).map((r) => (r as unknown[]).map((x) => (typeof x === 'string' ? x : ''))) : []
      if (!rows.length) return `<p${id}>${inl(b.html, c)}</p>`
      const w = Math.max(...rows.map((r) => r.length))
      const full = rows.map((r) => [...r, ...Array(w - r.length).fill('')])
      const align = Array.isArray(b.colAlign) ? (b.colAlign as unknown[]).map(String) : []
      return `<div${id}>${tableHtml(full, b.header !== false, align, (v) => inl(v, c))}</div>`
    }
    case 'image': {
      const src = String(b.src ?? '')
      const p = pictureOf(src, c.doc)
      const cap = b.caption ? `<figcaption>${inl(b.caption, c)}</figcaption>` : ''
      if (p) { c.pictures++; return `<figure${id}>${picture(p, String(b.alt ?? ''), b.width)}${cap}</figure>` }
      const host = src ? remoteHost(src, c.doc) : ''
      if (host) c.remote++
      return `<figure${id}><span class="missing">${escText(host ? t('Image from {host}', { host }) : t('Image'))}</span>${cap}</figure>`
    }
    case 'media': {
      const play = mediaPlayback(b)
      const src = String(b.src ?? '')
      const poster = pictureOf(String(b.poster ?? ''), c.doc)
      const word = play.kind === 'audio' ? t('Audio') : t('Video')
      const cap = b.caption ? `<figcaption>${inl(b.caption, c)}</figcaption>` : ''
      // a STILL, never a player: an export is a document to read and print,
      // and an embedded clip would make one page the size of a film
      if (poster) { c.pictures++; return `<figure${id}>${picture(poster, word, b.width)}${cap}</figure>` }
      const host = src && !src.startsWith('data:') && !src.startsWith('asset:') ? remoteHost(src, c.doc) : ''
      return `<figure${id}><span class="missing">${escText(host ? (play.kind === 'audio' ? t('Audio from {host}', { host }) : t('Video from {host}', { host })) : word)}</span>${cap}</figure>`
    }
    case 'pagelink': {
      const target = String(b.page ?? '')
      const page = c.trash.has(target) ? undefined : c.doc.pages.find((p) => p.id === target)
      const title = escText(page?.title || t('Untitled'))
      if (!page) return `<p${id}><span class="pagelink dead">[[?]]</span></p>`
      const href = c.pageAnchor.get(page.id)
      return `<p${id}>${href ? `<a class="pagelink" href="#${href}">${ICONS.link}${title}</a>` : `<span class="pagelink">${ICONS.page}${title}</span>`}</p>`
    }
    case 'embed': {
      const view = viewEmbed(b, c.doc, c.chain)
      const anchor = anchorOf(b)
      if (!view.ok) {
        const why = embedWhy(view.why, view.anchor)
        return `<div class="embed"${id}><p class="src">${escText(view.why === 'trashed' ? '' : view.page?.title ?? '')}</p><p class="missing">${escText(why)}</p></div>`
      }
      const src = escText(anchor ? `${view.page.title} › ${anchor}` : view.page.title)
      const href = c.pageAnchor.get(view.page.id)
      const inner: Ctx = { ...c, chain: [...c.chain, view.key] }
      const body = nodes(blockTree({ ...view.page, blocks: view.blocks }), inner)
      c.pictures = inner.pictures
      c.remote = inner.remote
      return `<div class="embed"${id}><p class="src">${href ? `<a href="#${href}">${src}</a>` : src}</p>${body}</div>`
    }
    case 'link': {
      const card = linkCard(b)
      const thumb = card.image ? pictureOf(card.image, c.doc) : null
      const inner = `${thumb ? picture(thumb, '', undefined) : ''}<span class="t">${escText(card.title || t('A link with nothing in it yet'))}</span>`
        + (card.desc ? `<span class="d">${escText(card.desc)}</span>` : '')
        + (card.site || card.url ? `<span class="s">${escText(card.site || card.url)}</span>` : '')
      return card.url
        ? `<a class="card"${id} href="${escAttr(card.url)}" rel="noopener noreferrer">${inner}</a>`
        : `<div class="card"${id}>${inner}</div>`
    }
    case 'prop': {
      const key = String((b as { key?: unknown }).key ?? '')
      const f = fieldByKey(c.doc, key)
      const label = typeof f?.label === 'string' && f.label ? f.label : key
      const v = propText(c.rel, c.doc.pages.find((p) => p.blocks.includes(b)), f, (b as { value?: unknown }).value)
      return propHtml(label, v, id)
    }
    case 'columns': return `<div class="cols"${id}>${kids()}</div>`
    case 'column': {
      const page = c.doc.pages.find((p) => p.blocks.includes(b))
      const share = page ? shareOf(page.blocks, b) : undefined
      return `<div class="col"${id}${share !== undefined ? ` style="flex-grow:${(share * 100).toFixed(2)}"` : ''}>${kids()}</div>`
    }
    case 'math': {
      const src = sourceOf(b.html)
      const r = src.trim() ? texToTree(src, true) : null
      return r?.ok ? `<div class="math"${id}>${mathHtml(r.tree)}</div>` : `<pre${id}><code>${escText(src)}</code></pre>`
    }
    case 'toc': {
      const page = c.doc.pages.find((p) => p.blocks.includes(b))
      return `<ul class="contents"${id}>` + outlineOf(page).map((h) => {
        const to = c.blockAnchor.get(h.id)
        return `<li class="l${h.level}">${to ? `<a href="#${to}">${escText(h.text)}</a>` : escText(h.text)}</li>`
      }).join('') + '</ul>'
    }
    case 'chart': case 'canvas': case 'view': case 'diagram':
      return figure(n, c)
    default:
      // AN UNKNOWN TYPE IS ITS TEXT — the format's own rule (README), so a
      // block a newer build wrote still reaches the export as what it says
      return `<p${id}>${inl(b.html, c)}</p>${kids()}`
  }
}

/** A chart, a canvas or a view: its drawing when there is one, else its data. */
function figure(n: BlockNode, c: Ctx): string {
  const b = n.b
  const id = idOf(b, c)
  const title = b.type === 'diagram' ? '' : plainText(b.html).trim()
  const drawn = c.figures.get(b.id)
  if (drawn) {
    c.pictures++
    const alt = title || (b.type === 'chart' ? t('Chart') : b.type === 'canvas' ? t('Canvas') : b.type === 'diagram' ? t('Diagram') : t('Issues'))
    // a drawing copied from the page's HTML (a board, a calendar) carries its
    // own heading; a native SVG (a timeline, a workload, a chart) is the plot
    // alone, so its name is written above it as the page shows it
    const cap = drawn.mime === 'image/svg+xml' && title ? `<p class="figtitle">${escText(title)}</p>` : ''
    return `<div class="fig"${id}>${cap}${picture(drawn, alt, undefined, 'drawn')}</div>`
  }
  if (b.type === 'diagram') return `<pre${id}><code>${escText(diagramSource(b.html))}</code></pre>`
  if (b.type === 'view') {
    const v = viewTable(c.doc, b, t('Untitled'))
    const rows = [v.head.map((h, i) => (i === 0 ? t('Page') : h)), ...v.rows.map((r) => r.cells)]
    const links = new Map(v.rows.map((r, i) => [i + 1, r.pageId]))
    let h = `<div class="view"${id}><p class="caption">${escText(v.title || t('Issues'))}<span class="count">${v.rows.length + v.more}</span></p>`
    h += '<div class="table"><table><thead><tr>' + rows[0].map((x) => `<th>${escText(x)}</th>`).join('') + '</tr></thead><tbody>'
    rows.slice(1).forEach((r, i) => {
      const pid = links.get(i + 1)!
      const a = c.pageAnchor.get(pid)
      h += '<tr>' + r.map((x, j) => `<td>${j === 0 && a ? `<a href="#${a}">${escText(x)}</a>` : escText(x)}</td>`).join('') + '</tr>'
    })
    h += '</tbody></table></div>'
    if (v.more) h += `<p class="missing">${escText(t('{n} more not shown', { n: v.more }))}</p>`
    return h + '</div>'
  }
  if (b.type === 'canvas') {
    // the cards, in order, as what they say
    return `<div class="view"${id}><p class="caption">${escText(title || t('Canvas'))}</p>${nodes(n.kids, c)}</div>`
  }
  return `<p class="figtitle"${id}>${escText(title || t('Chart'))}</p>`
}

/** Siblings, with consecutive list items of one kind gathered into one list. */
function nodes(list: BlockNode[], c: Ctx): string {
  let out = ''
  let i = 0
  while (i < list.length) {
    const kind = LIST_KIND[list[i].b.type]
    if (!kind) { out += block(list[i], c); i++; continue }
    const tag = kind === 'ol' ? 'ol' : 'ul'
    out += `<${tag}${kind === 'todo' ? ' class="todo"' : ''}>`
    while (i < list.length && LIST_KIND[list[i].b.type] === kind) {
      const n = list[i]
      const id = idOf(n.b, c)
      if (kind === 'todo') {
        const done = !!n.b.done
        out += `<li${id}${done ? ' class="done"' : ''}><span class="box" aria-hidden="true">${done ? '☑' : '☐'}</span>`
          + `<span class="body"><span class="text">${inl(n.b.html, c)}</span>${nodes(n.kids, c)}</span></li>`
      } else {
        out += `<li${id}>${inl(n.b.html, c)}${nodes(n.kids, c)}</li>`
      }
      i++
    }
    out += `</${tag}>`
  }
  return out
}

/** The footnotes a page references, after it. */
function notesHtml(page: Page, c: Ctx): string {
  const notes = c.notes
  if (!notes || !notes.order.length) return ''
  let h = `<section class="notes"><ol>`
  for (const label of notes.order) {
    const n = notes.num.get(label)!
    const text = noteOf(c.doc, label) ?? ''
    // a note's own text is numbered by THIS page too, but may not reference
    // further notes — a note is not prose with notes of its own
    const body = inline(inlineSegs(text), { ...c, notes: undefined })
    h += `<li id="n-${c.scope}-${n}">${body}${c.refsDone.has(n) ? ` <a class="back" href="#r-${c.scope}-${n}" aria-label="${escAttr(t('Back'))}">↩</a>` : ''}</li>`
  }
  void page
  return h + '</ol></section>'
}

/**
 * The page (and its sub-pages) as one standalone HTML document.
 */
export function pageToHtml(doc: SpacesDoc, rootId: string, opts: HtmlExportOpts = {}): HtmlExport {
  const list: ExportPage[] = exportPages(doc, rootId, !!opts.subtree)
  const pageAnchor = new Map<string, string>()
  list.forEach((e, i) => pageAnchor.set(e.page.id, `p${i + 1}`))
  // anchors for the blocks a `#p/<page>/<block>` link in the export points at
  const blockAnchor = new Map<string, string>()
  const included = new Set(list.map((e) => e.page.id))
  for (const { page } of list) {
    // a table of contents links every heading of its page
    if ((page.blocks ?? []).some((b) => b.type === 'toc')) for (const h of outlineOf(page)) if (!blockAnchor.has(h.id)) blockAnchor.set(h.id, `b${blockAnchor.size + 1}`)
    const text = JSON.stringify(page.blocks ?? [])
    for (const m of text.matchAll(/#p\/([^"\\/]+)\/([A-Za-z][A-Za-z0-9_-]{0,63})/g)) {
      if (included.has(m[1]) && !blockAnchor.has(m[2])) blockAnchor.set(m[2], `b${blockAnchor.size + 1}`)
    }
  }
  const c: Ctx = {
    doc, figures: opts.figures ?? new Map(), pageAnchor, blockAnchor,
    pictures: 0, remote: 0, scope: 'p1', refsDone: new Set(), chain: [], rel: relCtx(doc), trash: trashedIds(doc),
  }
  const measure = Math.round(numeric(doc.theme?.measure, 480, 1400, 720))
  const designs: Design[] = []
  const articles: string[] = []
  let firstCol = measure
  for (const [i, { page }] of list.entries()) {
    const d = resolvePageDesign(doc, page.id)?.design ?? PLAIN
    designs.push(d)
    c.scope = `p${i + 1}`
    c.notes = notesOnPage(doc, page)
    c.refsDone = new Set()
    c.chain = [page.id]
    const parts: string[] = []
    const cover = typeof page.cover === 'string' ? pictureOf(page.cover, doc) : null
    if (cover) { c.pictures++; parts.push(picture(cover, '', undefined, 'cover')) }
    const icon = iconHtml(page.icon)
    if (icon) parts.push(`<div class="icon" aria-hidden="true">${icon}</div>`)
    // where this page sits, when it is not the one the export started from
    if (i > 0) {
      const up = list.find((e) => e.page.id === page.parent)
      if (up) parts.push(`<p class="crumb"><a href="#${pageAnchor.get(up.page.id)}">${escText(up.page.title || t('Untitled'))}</a></p>`)
    }
    parts.push(`<h1 class="title">${escText(page.title || t('Untitled'))}</h1>`)
    const tree = blockTree(page)
    const head = headerLength(page)
    parts.push(nodes(tree.slice(0, head), c), ...workedOut(c.rel, page).map((w) => propHtml(w.label, w.text)), nodes(tree.slice(head), c))
    parts.push(notesHtml(page, c))
    // a page's own width, as the screen reads it (model.ts Page.width): a
    // board takes the room it needs unless the page says otherwise
    const wide = page.width === 'wide' || (page.width !== 'full' && (page.blocks ?? []).some((b) => b.type === 'view'))
    const col = page.width === 'full' ? 1400 : wide ? Math.max(measure, 1040) : measure
    if (i === 0) firstCol = col
    articles.push(`<article class="page" id="p${i + 1}" style="${escAttr(designVars(d))};--measure:${col}px">${parts.join('')}</article>`)
  }

  const root = list[0]?.page
  const rootDesign = designs[0] ?? PLAIN
  const title = root?.title || doc.title || t('Untitled')
  const dir = doc.theme?.dir === 'rtl' ? 'rtl' : 'ltr'
  const toc = list.length > 1
    ? `<nav class="toc" style="--measure:${firstCol}px"><h2>${escText(t('Contents'))}</h2><ol>`
      + list.map((e) => `<li style="padding-inline-start:${Math.min(e.depth, 6) * 16}px"><a href="#${pageAnchor.get(e.page.id)}">${escText(e.page.title || t('Untitled'))}</a></li>`).join('')
      + '</ol></nav>'
    : ''
  // Put together here on purpose. postbuild-compress.mjs finds the shell's own body
  // by its first opening tag, and this text is ahead of it in the build: written
  // out, it cost every space the look of its opening screen.
  const bodyTag = ['<', 'body'].join('')
  const html = '<!doctype html>\n'
    + `<html dir="${dir}">\n<head>\n<meta charset="utf-8">\n`
    + '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
    // the second guard: a script that somehow got in would not run, and
    // nothing in this file may reach the network
    + `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'">\n`
    + '<meta name="generator" content="bento/spaces">\n'
    + `<title>${escText(title)}</title>\n`
    + `<style>\n${fontFaces(doc, designs)}${SHEET}\n</style>\n</head>\n`
    + `${bodyTag} style="${escAttr(designVars(rootDesign))};--measure:${measure}px">\n${toc}${articles.join('\n')}\n</body>\n</html>\n`
  return { html, pages: list.length, pictures: c.pictures, remote: c.remote }
}

