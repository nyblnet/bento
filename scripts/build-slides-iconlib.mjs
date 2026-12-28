#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Generates slides/src/iconlib.generated.ts — the icon library behind
// Insert ▸ Icon: a curated subset of Lucide (ISC; part derived from Feather,
// MIT), vendored as SVG path data so it works offline inside the file.
//
//   node scripts/build-slides-iconlib.mjs           write the file
//   node scripts/build-slides-iconlib.mjs --check   fail if it is out of date (CI)
//
// lucide-static is a devDependency of slides/, pinned to an EXACT version; this
// script is its only reader. It reads icon-nodes.json (canonical names only —
// icons/*.svg also holds old aliases) and tags.json.
//
// Every icon becomes ONE path `d` in Lucide's 24×24 box:
// - line/polyline/polygon/circle/ellipse/rect nodes are converted to path data;
// - a lone moveto at the icon's own start point is appended when the icon has
//   a single subpath, so every icon is a COMPOUND path: the line and bezier
//   editors decline compound paths, and Moveable's resize box takes the icon.
//   A lone moveto draws nothing.
//
// A licence change upstream fails loudly: a human must update the NOTICE in
// slides/index.html and THIRD_PARTY_NOTICES.md first.

import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PKG = join(ROOT, 'slides/node_modules/lucide-static')
const OUT = join(ROOT, 'slides/src/iconlib.generated.ts')
const PINNED = '1.94.0'
const MAX_TAGS = 3

// Editorial: the categories in picker order, each icon in curated order. One
// icon may sit in several categories. Every name must exist in PINNED.
export const CURATED = {
  arrows: 'arrow-up arrow-down arrow-left arrow-right arrow-up-right arrow-down-right arrow-up-left arrow-down-left arrow-big-right arrow-big-up arrow-left-right arrow-up-down arrow-right-left chevron-up chevron-down chevron-left chevron-right chevrons-right chevrons-up corner-down-right corner-up-left move redo undo refresh-cw rotate-cw repeat shuffle trending-up trending-down move-right circle-arrow-right external-link',
  status: 'check check-check circle-check circle-check-big square-check x circle-x square-x circle-exclamation-point triangle-exclamation-point octagon-x info circle-question-mark ban circle-plus circle-minus plus minus thumbs-up thumbs-down star heart flag bell bell-ring badge-check sparkles zap loader circle-dot target award trophy medal',
  business: 'briefcase building building-complex factory store handshake presentation target goal rocket lightbulb puzzle network workflow kanban clipboard-list clipboard-check list-checks list-todo calendar-check scale gavel landmark crown package truck warehouse',
  charts: 'chart-bar chart-column chart-line chart-pie chart-area chart-scatter chart-spline chart-gantt chart-column-increasing chart-column-decreasing chart-no-axes-combined chart-candlestick activity gauge sigma percent table database',
  people: 'user users user-plus user-check user-x user-round users-round contact baby person person-wheelchair face-slightly-smiling face-slightly-frowning face-neutral hand heart-handshake brain eye glasses',
  communication: 'mail mail-open send message-circle message-square messages-square phone phone-call video mic megaphone at-sign share-2 rss inbox reply quote languages',
  devices: 'laptop monitor smartphone tablet tv watch keyboard mouse printer server hard-drive cpu wifi bluetooth battery plug camera headphones speaker gamepad-2 router cloud cloud-upload cloud-download',
  files: 'file file-text files folder folder-open archive book book-open bookmark clipboard paperclip notebook-pen pen pencil image film eighth-note download upload save link scissors copy trash search funnel settings sliders-horizontal',
  time: 'clock alarm-clock calendar calendar-days hourglass timer rewind watch sunrise sunset',
  nature: 'sun moon cloud cloud-rain snowflake wind flame droplet leaf trees tree-pine flower mountain waves-horizontal globe earth sprout recycle bug dog cat bird fish',
  transport: 'car bus train-front plane ship person-cycling truck rocket fuel map map-pin navigation compass route signpost',
  education: 'graduation-cap school book-open-text library pencil-ruler ruler calculator microscope flask-conical atom dna lightbulb notebook backpack',
  money: 'dollar-sign euro pound-sterling japanese-yen bitcoin coins banknote wallet credit-card piggy-bank receipt shopping-cart shopping-bag tag gift chart-line trending-up landmark',
  security: 'lock lock-open key shield shield-check shield-exclamation-point fingerprint-pattern scan-face eye-off user-lock bug',
  misc: 'house heart star globe map coffee utensils pizza gift party-popper eighth-notes dumbbell stethoscope pill hospital ambulance cross',
}

const fail = (msg) => { console.error(`build-slides-iconlib: ${msg}`); process.exit(1) }

if (!existsSync(join(PKG, 'package.json'))) fail('lucide-static is missing — run `npm ci` in slides/ (it is a pinned devDependency).')
const pkg = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8'))
if (pkg.version !== PINNED) fail(`lucide-static is ${pkg.version}, this generator is pinned to ${PINNED}. Re-curate and update PINNED deliberately.`)
const LICENSE = readFileSync(join(PKG, 'LICENSE'), 'utf8')
if (pkg.license !== 'ISC' || !LICENSE.startsWith('ISC License') || !LICENSE.includes('Cole Bemis')) {
  fail('the lucide-static licence changed. Update the NOTICE in slides/index.html and THIRD_PARTY_NOTICES.md, then this check.')
}
const NODES = JSON.parse(readFileSync(join(PKG, 'icon-nodes.json'), 'utf8'))
const TAGS = JSON.parse(readFileSync(join(PKG, 'tags.json'), 'utf8'))

const f = (n) => {
  const v = +(+n).toFixed(3)
  if (!Number.isFinite(v)) fail(`not a number: ${n}`)
  return String(v)
}
const NUM = /[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/
const pts = (s) => String(s).trim().split(/[\s,]+/).map(Number)

function nodeToD([tag, a], name) {
  switch (tag) {
    case 'path': {
      // A path's leading moveto is absolute even when written `m`; once paths
      // are concatenated it would turn relative, so it is rewritten as `M`
      // (and its implicit linetos, relative, as an explicit `l`).
      const mm = new RegExp(`^\\s*([Mm])\\s*(${NUM.source})[\\s,]*(${NUM.source})[\\s,]*(.*)$`, 's').exec(a.d)
      if (!mm) fail(`${name}: a path that does not start with a moveto`)
      const [, cmd, x, y, rest] = mm
      const implicit = /^[-+.\d]/.test(rest) ? (cmd === 'm' ? 'l' : 'L') : ''
      return `M${f(x)} ${f(y)}${implicit}${rest.trim()}`
    }
    case 'line': return `M${f(a.x1)} ${f(a.y1)}L${f(a.x2)} ${f(a.y2)}`
    case 'polyline':
    case 'polygon': {
      const p = pts(a.points)
      let d = `M${f(p[0])} ${f(p[1])}`
      for (let i = 2; i + 1 < p.length; i += 2) d += `L${f(p[i])} ${f(p[i + 1])}`
      return tag === 'polygon' ? d + 'z' : d
    }
    case 'circle':
    case 'ellipse': {
      const cx = +a.cx, cy = +a.cy
      const rx = tag === 'circle' ? +a.r : +a.rx, ry = tag === 'circle' ? +a.r : +a.ry
      return `M${f(cx - rx)} ${f(cy)}a${f(rx)} ${f(ry)} 0 1 0 ${f(2 * rx)} 0a${f(rx)} ${f(ry)} 0 1 0 ${f(-2 * rx)} 0z`
    }
    case 'rect': {
      const x = +a.x || 0, y = +a.y || 0, w = +a.width, h = +a.height
      let rx = a.rx != null ? +a.rx : a.ry != null ? +a.ry : 0
      let ry = a.ry != null ? +a.ry : rx
      rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2)
      if (!rx || !ry) return `M${f(x)} ${f(y)}h${f(w)}v${f(h)}h${f(-w)}z`
      const iw = w - 2 * rx, ih = h - 2 * ry
      return `M${f(x + rx)} ${f(y)}h${f(iw)}a${f(rx)} ${f(ry)} 0 0 1 ${f(rx)} ${f(ry)}v${f(ih)}` +
        `a${f(rx)} ${f(ry)} 0 0 1 ${f(-rx)} ${f(ry)}h${f(-iw)}a${f(rx)} ${f(ry)} 0 0 1 ${f(-rx)} ${f(-ry)}` +
        `v${f(-ih)}a${f(rx)} ${f(ry)} 0 0 1 ${f(rx)} ${f(-ry)}z`
    }
    default: fail(`${name}: unsupported node <${tag}>`)
  }
}

export function iconD(name) {
  const nodes = NODES[name]
  if (!nodes) fail(`"${name}" is not an icon in lucide-static ${PINNED}`)
  let d = nodes.map((n) => nodeToD(n, name)).join('')
  if ((d.match(/[Mm]/g)?.length ?? 0) < 2) {
    const m = new RegExp(`^M(${NUM.source}) (${NUM.source})`).exec(d)
    if (!m) fail(`${name}: cannot read its first moveto`)
    d += `M${f(m[1])} ${f(m[2])}`
  }
  if (/[<>`]|\$\{/.test(d)) fail(`${name}: unsafe character in path data`)
  if (!/^[MmLlHhVvCcSsQqTtAaZz0-9\s,.+\-eE]+$/.test(d)) fail(`${name}: path data outside the document gate's alphabet`)
  return d
}

function iconTags(name) {
  const words = new Set(name.split('-'))
  const out = []
  for (const raw of TAGS[name] ?? []) {
    const tag = String(raw).toLowerCase().replace(/[|,\n\r]/g, ' ').replace(/\s+/g, ' ').trim()
    if (!tag || out.includes(tag)) continue
    if (tag.split(' ').every((w) => words.has(w))) continue
    out.push(tag)
    if (out.length === MAX_TAGS) break
  }
  return out
}

const cats = Object.keys(CURATED)
const order = [] // curated order: first appearance
const catsOf = new Map()
cats.forEach((c, ci) => {
  for (const name of CURATED[c].split(/\s+/)) {
    if (!NODES[name]) fail(`"${name}" (${c}) is not an icon in lucide-static ${PINNED}`)
    if (!catsOf.has(name)) { catsOf.set(name, []); order.push(name) }
    if (!catsOf.get(name).includes(ci)) catsOf.get(name).push(ci)
  }
})

// each category's own curated order, as indices into the icon list
const catOrder = cats.map((c) => [...new Set(CURATED[c].split(/\s+/))].map((n) => order.indexOf(n)).join(',')).join('|')
const lines = order.map((name) => `${name}|${catsOf.get(name).join(',')}|${iconTags(name).join(',')}|${iconD(name)}`)
const data = lines.join('\n')

const text = `// SPDX-License-Identifier: ISC AND MIT
// GENERATED by scripts/build-slides-iconlib.mjs from lucide-static ${PINNED} — do not edit.
// Icon artwork © Lucide Icons and Contributors (ISC); icons derived from Feather © Cole Bemis (MIT).
// See THIRD_PARTY_NOTICES.md and the NOTICE comment in slides/index.html.
export const LUCIDE_VERSION = '${PINNED}'
export const ICON_CATS = [${cats.map((c) => `'${c}'`).join(', ')}] as const
/** One icon per line: name|category indices (comma)|tags (comma)|d. Parsed lazily (iconlib.ts). */
export const ICON_DATA = ${JSON.stringify(data)}
/** Per category (ICON_CATS order, '|'-separated): its icons in curated order, as indices into ICON_DATA's lines. */
export const ICON_CAT_ORDER = ${JSON.stringify(catOrder)}
`

if (process.argv.includes('--check')) {
  const cur = existsSync(OUT) ? readFileSync(OUT, 'utf8') : ''
  if (cur !== text) fail('slides/src/iconlib.generated.ts is out of date — run node scripts/build-slides-iconlib.mjs')
  console.log(`build-slides-iconlib: up to date (${order.length} icons)`)
} else {
  writeFileSync(OUT, text)
  console.log(`build-slides-iconlib: wrote ${order.length} icons, ${text.length} chars`)
}
