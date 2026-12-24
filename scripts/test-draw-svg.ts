#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw SVG writer rig.  node scripts/test-draw-svg.ts
//
// draw/src/svg.ts is the ONE place a drawing becomes markup: the canvas, the
// SVG export, the file-manager preview and embeds all use its strings. So it
// is also the one place where a value from a file, a paste or a peer could
// become markup it was never meant to be. This rig proves three things:
//
//   1. NOTHING FROM AN ITEM BECOMES MARKUP. Hostile text, colours, kinds, ids,
//      tips and route data are run through every entry point, and the output
//      is PARSED by a strict checker written here (no dependency): only the
//      nine elements and the known attributes may appear, no attribute may
//      start with "on", none may hold "url(" (save one shape: a fill naming a
//      hatch <pattern> with a `bdh` id of [a-z0-9_], defined in the same
//      output), and the text that comes back out of the parse is the text
//      that went in.
//
//   2. THE OUTPUT IS WELL-FORMED XML WITH FINITE NUMBERS, whatever goes in:
//      every kind at several sizes, broken boxes, broken routes, and a seeded
//      fuzz of a few hundred random pages (mulberry32, never Math.random, so
//      a failure can be replayed).
//
//   3. THE LAYOUT RULES HOLD: wrapping and its caps, the sticky note's
//      shrink-to-fit and its floor, the tips, the bounds, and that the same
//      input always gives the same string.
//
//   4. STYLE PRESETS (fill styles, the Sketch look, sizes): the sketch of a
//      fixed item is a golden string, repeats, and does not depend on the
//      order of items; an arc is flattened onto its ellipse; a hatch's id
//      holds nothing of a hostile colour; an unknown fill style draws as none
//      was given; parseDoc keeps the keys; the size presets write `sw` and
//      `size` and nothing else.
//
// Routes are built by hand: the rig must not depend on router.ts.

import type { Box, Edge, Item, Page, Routed, Shape } from '../draw/src/model.ts';
import { KINDS, filled, lookOf } from '../draw/src/kinds.ts';
import {
  FONT, estimate, esc, safeColor, wrapLines, labelLayout, shapeMarkup, edgeMarkup, pageSvg, itemsBounds, hatchId,
} from '../draw/src/svg.ts';
import { flatten, hash32, wobble } from '../draw/src/sketch.ts';
import { parseDoc } from '../draw/src/model.ts';
import {
  PLAIN, applyFillStyle, applySize, applySketch, decorate, fillStyleOf, readStyle, sizeOf, sizeValues,
} from '../draw/src/presets.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);
const C = (code: number) => String.fromCharCode(code);

// ───────────────────────────────────────────── the strict checker
//
// A deliberately small XML reader: elements, double-quoted attributes, text
// and the five named entities plus numeric ones. Anything else (a comment, a
// processing instruction, CDATA, a single-quoted or unquoted attribute, a
// stray "<" or "&") is an error, because the writer never has a reason to
// produce one.

const ELEMENTS = new Set(['svg', 'g', 'path', 'rect', 'text', 'tspan', 'title', 'desc', 'pattern']);
const ATTRS = new Set([
  'xmlns', 'viewBox', 'width', 'height', 'role', 'transform', 'opacity', 'd', 'fill', 'stroke', 'stroke-width',
  'stroke-linejoin', 'stroke-linecap', 'stroke-dasharray', 'x', 'y', 'rx', 'font-family', 'font-size',
  'font-weight', 'text-anchor', 'xml:space', 'fill-opacity', 'id', 'patternUnits', 'patternTransform',
]);
/** The one id the writer makes, and the one url() it may write: a hatch. */
const HATCH_ID = /^bdh[a-z0-9_]+$/;
const HATCH_REF = /^url\(#(bdh[a-z0-9_]+)\)$/;
const XML_BAD = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

interface El { name: string; attrs: Record<string, string>; text: string; depth: number }
interface Parsed { err: string | null; els: El[]; roots: number }

function decode(s: string): string | null {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '&') { out += s[i]; continue; }
    const end = s.indexOf(';', i);
    if (end < 0) return null;
    const name = s.slice(i + 1, end);
    if (name in ENTITY) out += ENTITY[name];
    else if (/^#[0-9]+$/.test(name)) out += String.fromCodePoint(Number(name.slice(1)));
    else if (/^#x[0-9a-fA-F]+$/.test(name)) out += String.fromCodePoint(parseInt(name.slice(2), 16));
    else return null;
    i = end;
  }
  return out;
}

function parse(xml: string): Parsed {
  const els: El[] = [];
  const stack: El[] = [];
  let roots = 0;
  const fail = (err: string): Parsed => ({ err, els, roots });
  if (XML_BAD.test(xml) || xml.includes(C(0xFFFE)) || xml.includes(C(0xFFFF))) return fail('a character XML forbids');
  let i = 0;
  while (i < xml.length) {
    if (xml[i] !== '<') {
      let end = xml.indexOf('<', i);
      if (end < 0) end = xml.length;
      const raw = xml.slice(i, end);
      if (raw.includes('>')) return fail(`a bare ">" in text at ${i}`);
      const text = decode(raw);
      if (text === null) return fail(`a bad "&" in text at ${i}`);
      if (!stack.length) { if (raw.trim()) return fail(`text outside any element at ${i}`); } else stack[stack.length - 1].text += text;
      i = end;
      continue;
    }
    if (xml[i + 1] === '/') {
      const m = /^<\/([A-Za-z][A-Za-z0-9]*)>/.exec(xml.slice(i, i + 40));
      if (!m) return fail(`a malformed closing tag at ${i}`);
      const top = stack.pop();
      if (!top || top.name !== m[1]) return fail(`</${m[1]}> closes ${top ? `<${top.name}>` : 'nothing'} at ${i}`);
      i += m[0].length;
      continue;
    }
    const nm = /^<([A-Za-z][A-Za-z0-9]*)/.exec(xml.slice(i, i + 40));
    if (!nm) return fail(`a "<" that opens no tag at ${i}`);
    const el: El = { name: nm[1], attrs: {}, text: '', depth: stack.length };
    i += nm[0].length;
    for (;;) {
      if (xml.startsWith('/>', i)) { i += 2; break; }
      if (xml[i] === '>') { i += 1; stack.push(el); break; }
      if (xml[i] !== ' ') return fail(`no space before an attribute of <${el.name}> at ${i}`);
      i += 1;
      const am = /^([A-Za-z_][A-Za-z0-9_:.-]*)="([^"<]*)"/.exec(xml.slice(i));
      if (!am) return fail(`a malformed or unquoted attribute of <${el.name}> at ${i}`);
      if (am[1] in el.attrs) return fail(`<${el.name}> has ${am[1]} twice`);
      const v = decode(am[2]);
      if (v === null) return fail(`a bad "&" in ${am[1]} of <${el.name}>`);
      el.attrs[am[1]] = v;
      i += am[0].length;
    }
    if (el.depth === 0) roots++;
    els.push(el);
  }
  if (stack.length) return fail(`<${stack[stack.length - 1].name}> is never closed`);
  return { err: null, els, roots };
}

/** Everything the writer promises about its output, as one verdict. */
function verdict(xml: string): string | null {
  const p = parse(xml);
  if (p.err) return p.err;
  const patterns = new Set<string>();
  for (const el of p.els) {
    if (!('id' in el.attrs)) continue;
    if (el.name !== 'pattern' || !HATCH_ID.test(el.attrs.id)) return `an id the writer never makes: <${el.name} id="${el.attrs.id}">`;
    if (patterns.has(el.attrs.id)) return `the id ${el.attrs.id} twice in one picture`;
    patterns.add(el.attrs.id);
  }
  for (const el of p.els) {
    if (!ELEMENTS.has(el.name)) return `an element the writer never makes: <${el.name}>`;
    if (el.name === 'pattern' && !('id' in el.attrs)) return 'a pattern with no id';
    for (const [k, v] of Object.entries(el.attrs)) {
      if (!ATTRS.has(k)) return `an attribute the writer never makes: ${k}`;
      if (/^on/i.test(k) || k === 'href' || k === 'style') return `a dangerous attribute: ${k}`;
      if (k === 'fill' && /url/i.test(v)) {
        const m = HATCH_REF.exec(v);
        if (!m || !patterns.has(m[1])) return `fill holds "${v}", which names no hatch drawn here`;
        continue;
      }
      if (k === 'patternTransform' && v !== 'rotate(45)') return `patternTransform holds "${v}"`;
      if (k === 'patternUnits' && v !== 'userSpaceOnUse') return `patternUnits holds "${v}"`;
      if (/url\s*\(|javascript:|expression\s*\(|var\s*\(/i.test(v)) return `${k} holds "${v}"`;
      if (/NaN|Infinity|undefined|null|\[object/.test(v)) return `${k} holds "${v}"`;
      if (['d', 'viewBox', 'transform', 'stroke-dasharray'].includes(k) && !/^[A-Za-z0-9 .,()+-]*$/.test(v)) return `${k} holds "${v}"`;
      if (['x', 'y', 'rx', 'width', 'height', 'font-size', 'stroke-width', 'opacity', 'fill-opacity'].includes(k) && !/^-?[0-9]+(\.[0-9]+)?(e[+-]?[0-9]+)?$/.test(v)) return `${k} is not a number: "${v}"`;
    }
  }
  return null;
}

const good = (xml: string, m: string) => { const v = verdict(xml); ok(v === null, v === null ? m : `${m} -> ${v}`); };
const linesOf = (xml: string): string[] => parse(xml).els.filter((e) => e.name === 'tspan').map((e) => e.text);
const count = (xml: string, name: string): number => parse(xml).els.filter((e) => e.name === name).length;

// ─────────────────────────────────────────────────────── fixtures

const shape = (over: Record<string, unknown> = {}): Shape => ({ id: 's1', kind: 'rect', x: 10, y: 20, w: 140, h: 80, ...over }) as Shape;
const edge = (over: Record<string, unknown> = {}): Edge => ({ id: 'e1', kind: 'edge', from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, ...over }) as Edge;
/** A straight route from (x0,y0) to (x1,y1), as router.ts would describe it. */
function straight(x0: number, y0: number, x1: number, y1: number): Routed {
  const len = Math.hypot(x1 - x0, y1 - y0) || 1;
  const u = { x: (x1 - x0) / len, y: (y1 - y0) / len };
  return {
    a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, d: `M${x0} ${y0}L${x1} ${y1}`,
    flat: [{ x: x0, y: y0 }, { x: x1, y: y1 }], da: u, db: u,
    label: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 },
    box: { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) },
  };
}
const route = (e: Edge): Routed => straight(e.from.x ?? 0, e.from.y ?? 0, e.to.x ?? 0, e.to.y ?? 0);

const HOSTILE = [
  '<script>alert(1)</script>',
  '"><script>alert(1)</script>',
  "' onload='alert(1)",
  '" onclick="alert(1)" x="',
  '</text></svg><svg onload=alert(1)>',
  '<img src=x onerror=alert(1)>',
  ']]><foreignObject><iframe src="javascript:alert(1)"/></foreignObject>',
  '&lt;already&amp;escaped&#x3c;',
  'url(javascript:alert(1))',
  'red;background:url(x)',
  '<a href="javascript:alert(1)">x</a>',
  `nul${C(0)}bell${C(7)}esc${C(27)}`,
  `lone${C(0xD800)}high and${C(0xDC00)}low`,
  `non${C(0xFFFE)}chars${C(0xFFFF)}`,
  '<!-- comment --><?pi?><![CDATA[x]]>',
];

// ════════════════════════════════════════════════════════════════

H('esc: text can never be markup');
{
  ok(esc('<b a="1" c=\'2\'>&</b>') === '&lt;b a=&quot;1&quot; c=&apos;2&apos;&gt;&amp;&lt;/b&gt;', 'the five characters are escaped');
  ok(esc('&amp;') === '&amp;amp;', 'an entity in the text is text: it is escaped again, never trusted');
  ok(esc(`a${C(0)}b${C(8)}c${C(11)}d${C(12)}e${C(31)}f`) === 'abcdef', 'C0 controls are dropped');
  ok(esc('a\tb\nc\rd') === 'a\tb\nc\rd', 'tab, newline and return are kept');
  ok(esc(`a${C(0xFFFE)}b${C(0xFFFF)}c`) === 'abc', 'U+FFFE and U+FFFF are dropped');
  ok(esc(`a${C(0xD83D)}b`) === 'ab' && esc(`a${C(0xDE00)}b`) === 'ab', 'a lone surrogate, high or low, is dropped');
  ok(esc(`a${C(0xD83D)}${C(0xDE00)}b`) === `a${C(0xD83D)}${C(0xDE00)}b`, 'a whole surrogate pair is kept');
  ok(esc(`${C(0xDE00)}${C(0xD83D)}`) === '', 'a pair the wrong way round is two lone halves');
  ok(esc('') === '' && esc('plain 123') === 'plain 123', 'plain text is untouched');
  for (const h of HOSTILE) {
    const e = esc(h);
    if (/[<>"']/.test(e) || parse(`<g>${e}</g>`).err !== null) { ok(false, `esc leaves markup in ${JSON.stringify(h)}`); }
  }
  ok(true, `every hostile string (${HOSTILE.length}) escapes to text a strict parser accepts`);
  ok(HOSTILE.filter((h) => !XML_BAD.test(h) && !h.includes(C(0xFFFE))).every((h) => decode(esc(h)) === h), 'and decoding gives the original back');
}

H('safeColor: a whitelist');
{
  const yes = [
    'none', 'transparent', 'currentColor', 'red', 'RebeccaPurple', 'lightgoldenrodyellow',
    '#abc', '#ABCD', '#a1b2c3', '#A1B2C3D4',
    'rgb(1,2,3)', 'rgb(1, 2, 3)', 'rgba(1,2,3,0.5)', 'rgb(10% 20% 30% / 50%)', 'hsl(120deg, 50%, 50%)',
    'hsla(120, 50%, 50%, .3)', 'RGB(0,0,0)', '  #fff  ',
  ];
  for (const c of yes) ok(safeColor(c, 'FB') === c.trim(), `accepts ${JSON.stringify(c)}`);
  const no: unknown[] = [
    'url(javascript:alert(1))', 'url(#grad)', 'URL(x)', 'red;background:url(x)', '#12', '#12345', '#1234567', '#xyz', '#',
    '"><script>', "red'", 'red"', 'red>', '<red', 'red\\', 'var(--x)', 'expression(alert(1))', 'rgb(var(--x))',
    'rgb(calc(1+1),2,3)', 'rgb(1,2,3);x', 'rgb(1,2,3', 'rgb(url(x))', 'color-mix(in srgb, red, blue)', 'image-set(x)',
    'attr(x)', 'red blue', 'light-blue', 'a'.repeat(21), '', ' ', 'rgb(-1,2,3)', 'rgb(1e3,2,3)',
    `#fff${C(0)}`, 'javascript:alert(1)', '&#x72;ed', '-moz-x', '#fff /* x */',
    undefined, null, 0, 16711680, true, {}, ['red'], { toString: () => 'red' },
  ];
  for (const c of no) ok(safeColor(c, 'FB') === 'FB', `rejects ${typeof c === 'string' ? JSON.stringify(c.slice(0, 40)) : String(c)}`);
  ok(safeColor(`rgb(${'1,'.repeat(100)}1)`, 'FB') === 'FB', 'an over-long value is rejected before it is examined');
}

H('estimate: a deterministic measure');
{
  ok(estimate('', 16, false) === 0, 'empty text has no width');
  ok(estimate('漢字', 10, false) === 20, 'CJK characters are a full em each');
  ok(estimate('한글', 10, false) === 20 && estimate('カナ', 10, false) === 20, 'so are Hangul and kana');
  ok(estimate('iii', 10, false) < estimate('aaa', 10, false) && estimate('aaa', 10, false) < estimate('MMM', 10, false), 'narrow letters are narrower, wide ones wider');
  ok(estimate('abc', 20, false) === 2 * estimate('abc', 10, false), 'width scales with size');
  ok(estimate('abc', 10, true) > estimate('abc', 10, false), 'bold is wider');
  ok(estimate('e' + C(0x301), 10, false) === estimate('e', 10, false), 'a combining mark adds no width');
}

H('wrapLines');
{
  const W = (t: string, w: number, size = 10) => wrapLines(t, w, size, false, estimate);
  ok(W('', 100).length === 0, 'empty text is no lines');
  ok(JSON.stringify(W('a\nb', 100)) === '["a","b"]', 'an explicit newline breaks');
  ok(JSON.stringify(W('a\n\nb\n', 100)) === '["a","","b",""]', 'empty lines are kept, a trailing one too');
  ok(JSON.stringify(W('a\r\nb\rc', 100)) === '["a","b","c"]', 'CRLF and CR are one break each');
  ok(JSON.stringify(W(`a${C(0x2028)}b`, 100)) === '["a","b"]', 'a Unicode line separator breaks');
  const para = W('the quick brown fox jumps over the lazy dog', 60);
  ok(para.length > 1 && para.every((l) => estimate(l, 10, false) <= 60), 'a paragraph wraps at spaces, every line within the width');
  ok(para.join(' ') === 'the quick brown fox jumps over the lazy dog', 'and loses no word');
  ok(para.every((l) => l === l.trim()), 'no line starts or ends with a space');
  const long = W('Pneumonoultramicroscopicsilicovolcanoconiosis', 40);
  ok(long.length > 3 && long.join('') === 'Pneumonoultramicroscopicsilicovolcanoconiosis', 'a word wider than the box breaks by characters, losing none');
  ok(long.every((l) => estimate(l, 10, false) <= 40), 'each piece within the width');
  const mixed = W('ab Pneumonoultramicroscopic cd', 40);
  ok(mixed[0] === 'ab' && mixed.join('').replace(/ /g, '') === 'abPneumonoultramicroscopiccd', 'a long word after a short one starts its own line');
  const cjk = W('漢字漢字漢字漢', 30);
  ok(JSON.stringify(cjk) === JSON.stringify(['漢字漢', '字漢字', '漢']), 'CJK text breaks between characters with no spaces');
  const cjkMixed = W('hello漢字漢字world', 50);
  ok(cjkMixed.length >= 2 && cjkMixed.join('') === 'hello漢字漢字world', 'mixed Latin and CJK wraps and loses nothing');
  const zero = W('abc de', 0);
  ok(JSON.stringify(zero) === '["a","b","c","d","e"]', 'maxWidth 0: one character per line, and it ends');
  ok(JSON.stringify(W('abc', -50)) === '["a","b","c"]', 'a negative width behaves as zero');
  ok(JSON.stringify(W('abc', NaN)) === '["a","b","c"]', 'a NaN width behaves as zero');
  ok(JSON.stringify(W('a b c', Infinity)) === '["a b c"]', 'an infinite width never wraps');
  ok(JSON.stringify(wrapLines('a b', 100, NaN, false, estimate)) === '["a b"]', 'a NaN size does not hang or throw');
  ok(JSON.stringify(wrapLines('a b', 100, 10, false, () => NaN)) === '["a b"]', 'a measure that returns NaN does not hang or throw');
  ok(JSON.stringify(W('aaa   bbb', 20)) === '["aaa","bbb"]', 'spaces at a wrap are dropped: they do not count toward width');
  ok(JSON.stringify(W('hello     ', 30)) === '["hello"]', 'trailing spaces alone never cause a wrap');
  ok(JSON.stringify(W('  indented', 200)) === '["  indented"]', 'spaces at the start of a paragraph are kept');
  ok(JSON.stringify(W('a\tb', 200)) === '["a b"]', 'a tab is a space');
  ok(JSON.stringify(W(`a${C(0)}b${C(0xD800)}c`, 200)) === '["abc"]', 'characters XML forbids are gone from the lines, so lines are exactly what is drawn');
  const acc = W('e' + C(0x301) + 'e' + C(0x301) + 'e' + C(0x301), 0);
  ok(acc.length === 3 && acc.every((l) => l === 'e' + C(0x301)), 'a combining mark stays with its letter');

  const many = W('x\n'.repeat(500), 100);
  ok(many.length === 200 && many[199] === '…' && many[198] === 'x', 'more than 200 lines: capped at 200, the last one an ellipsis');
  ok(W('x\n'.repeat(199) + 'x', 100).length === 200 && W('x\n'.repeat(199) + 'x', 100)[199] === 'x', 'exactly 200 lines is not truncated');
  const huge = W('word '.repeat(10000), 2000);
  ok(huge.length <= 200 && huge[huge.length - 1] === '…', 'more than 20,000 characters: truncated with a final ellipsis line');
  ok(huge.join(' ').length <= 20000 + 200, 'and no more than 20,000 characters are laid out');
  const exact = W('a'.repeat(20000), 1e9);
  ok(exact.length === 1 && exact[0].length === 20000, 'exactly 20,000 characters is not truncated');
  const t0 = Date.now();
  const bomb = W('漢'.repeat(2_000_000), 0);
  ok(bomb.length === 200 && Date.now() - t0 < 2000, 'two million characters at width 0 return 200 lines promptly');
  const split = W('a'.repeat(19999) + C(0xD83D) + C(0xDE00), 1e9);
  ok(split.every((l) => !XML_BAD.test(l)), 'the 20,000 cut never leaves half a surrogate pair');
}

H('every kind draws, with finite numbers only');
{
  const sizes: Array<[number, number]> = [[1, 1], [2, 300], [300, 2], [140, 80], [17.333, 9.777], [4000, 3000], [1e7, 1e7]];
  let bad = 0, drawn = 0;
  for (const kind of Object.keys(KINDS)) {
    for (const [w, h] of sizes) {
      for (const text of ['', 'Label', 'two\nlines of words that wrap']) {
        const xml = shapeMarkup(shape({ kind, w, h, text }), estimate);
        drawn++;
        const v = verdict(xml);
        if (v !== null || /NaN|Infinity|undefined/.test(xml)) { bad++; console.log(`  FAIL  ${kind} ${w}x${h}: ${v}`); }
        // a picture with nothing to show is its empty frame: a box, a mountain and a sun
        if (count(xml, 'path') !== (kind === 'image' ? 3 : 1)) { bad++; console.log(`  FAIL  ${kind} ${w}x${h}: not exactly one path`); }
        if (text && linesOf(xml).join('') === '') { bad++; console.log(`  FAIL  ${kind} ${w}x${h}: the label is missing`); }
      }
    }
  }
  ok(bad === 0, `${Object.keys(KINDS).length} kinds x ${sizes.length} sizes x 3 labels = ${drawn} shapes, all well-formed, finite, one path each, label present`);
  ok(Object.keys(KINDS).length >= 51, 'the kind table was really read (51 or more kinds)');
  // a picture is a kind of its own, out of the palette; with nothing to show it is an empty frame
  const pic = 'image' in KINDS ? shapeMarkup(shape({ kind: 'image', w: 200, h: 100, src: 'javascript:alert(1)' }), estimate) : '';
  ok(!KINDS.image?.set && count(pic, 'path') === 3 && !/<image|href/.test(pic) && verdict(pic) === null, 'the picture kind is not in the palette, and without its asset draws an empty frame of paths, with no href');
  const out: string[] = [];
  // a frame's title sits above it and a picture's caption below it, on purpose
  for (const [kind, k] of Object.entries(KINDS)) if (kind !== 'frame' && kind !== 'image') for (const [w, h] of [[k.w, k.h], [k.w * 2, k.h], [k.w, k.h * 2]]) {
    const b = k.textBox ? k.textBox(w, h) : { x: 8, y: 8, w: w - 16, h: h - 16 };
    if (b.x < -0.01 || b.y < -0.01 || b.w < 20 || b.h < 10 || b.x + b.w > w + 0.01 || b.y + b.h > h + 0.01) out.push(`${kind} ${w}x${h} ${JSON.stringify(b)}`);
  }
  ok(out.length === 0, `every label has room inside its shape (${out.slice(0, 4).join('; ')})`);

  const rectD = parse(shapeMarkup(shape({ kind: 'rect' }), estimate)).els[0].attrs.d;
  ok(rectD === 'M0 0H140V80H0Z', 'a rectangle is the box');
  for (const kind of ['no-such-kind', 'constructor', '__proto__', 'toString', 'hasOwnProperty', '', '<script>']) {
    ok(parse(shapeMarkup(shape({ kind }), estimate)).els[0].attrs.d === rectD, `an unknown kind (${JSON.stringify(kind)}) draws as a rectangle`);
  }
  ok(parse(shapeMarkup(shape({ kind: 'ellipse' }), estimate)).els[0].attrs.d !== rectD, 'and a known kind does not (the check above is not vacuous)');

  for (const over of [{ w: NaN }, { h: Infinity }, { w: -5, h: 0 }, { x: NaN, y: NaN }, { w: 'wide' }, { w: undefined, h: null }, { rot: NaN }, { sw: NaN, size: NaN, opacity: NaN }, { sw: -1, size: 1e9, opacity: 7 }]) {
    good(shapeMarkup(shape({ ...over, text: 'x' }), estimate), `a broken box or look ${JSON.stringify(over)} still draws finite markup`);
  }
}

H('the look reaches the markup through validators');
{
  const p = (over: Record<string, unknown>) => parse(shapeMarkup(shape(over), estimate)).els;
  const a = p({ fill: '#ff0000', stroke: 'rgb(1,2,3)', sw: 3 })[0].attrs;
  ok(a.fill === '#ff0000' && a.stroke === 'rgb(1,2,3)' && a['stroke-width'] === '3' && a['stroke-linejoin'] === 'round', 'fill, stroke, width and join are written');
  const bad = p({ fill: 'url(#x)', stroke: 'red;x', color: 'var(--c)', text: 'T' });
  ok(bad[0].attrs.fill === KINDS.rect.fill && bad[0].attrs.stroke === KINDS.rect.stroke, 'a rejected fill or stroke falls back to the kind default');
  ok(bad.find((e) => e.name === 'text')!.attrs.fill === KINDS.rect.color, 'a rejected label colour falls back to the kind default');
  ok(p({ dash: 'dashed', sw: 2 })[0].attrs['stroke-dasharray'] === '8 6', 'dashed is 4 and 3 stroke widths');
  const dot = p({ dash: 'dotted', sw: 2 })[0].attrs;
  ok(dot['stroke-dasharray'] === '0 4.4' && dot['stroke-linecap'] === 'round', 'dotted is zero-length round-capped dashes 2.2 widths apart');
  ok(p({ dash: 'wavy' })[0].attrs['stroke-dasharray'] === undefined, 'an unknown dash is solid');
  const faded = p({ opacity: 0.5, text: 'T' });
  ok(faded[0].name === 'g' && faded[0].attrs.opacity === '0.5', 'opacity below 1 fades the whole shape as one group');
  ok(p({ text: 'T' })[0].name === 'path', 'full opacity adds no group');
  const t = p({ text: 'T', bold: true, size: 20, color: '#123456' }).find((e) => e.name === 'text')!.attrs;
  ok(t['font-family'] === FONT && t['font-size'] === '20' && t['font-weight'] === '600' && t.fill === '#123456', 'the label carries font, size, weight and colour');
  ok(p({ text: 'T' }).find((e) => e.name === 'text')!.attrs['font-weight'] === undefined, 'no weight unless bold');
  ok(p({}).every((e) => e.name !== 'text'), 'no label, no text element');
  ok(p({ text: 42 }).every((e) => e.name !== 'text'), 'a label that is not a string is not drawn');
  ok(parse(shapeMarkup(shape({ x: 500, y: 900, rot: 45 }), estimate)).els[0].attrs.d === 'M0 0H140V80H0Z', 'position and rotation are the caller\'s: the markup is in the shape\'s own coordinates');
}

H('label layout');
{
  const s = shape({ w: 200, h: 100, text: 'one\ntwo', size: 10 });
  const mid = labelLayout(s, estimate);
  ok(mid.size === 10 && mid.lineHeight === 13 && mid.lines.length === 2, 'size, 1.3 line height and the lines are reported');
  ok(mid.anchor === 'middle' && mid.x === 100, 'centred: the anchor is the middle of the text box');
  // text box is the shape inset by 8: y 8, h 84. Two 13 px lines centred start at 8 + (84 - 26) / 2 = 37; baseline 37 + 1.0 x 10.
  ok(mid.y0 === 47, 'vertically centred: the first baseline is the top of the block plus one font size');
  const left = labelLayout(shape({ w: 200, h: 100, text: 'x', align: 'left' }), estimate);
  const right = labelLayout(shape({ w: 200, h: 100, text: 'x', align: 'right' }), estimate);
  ok(left.anchor === 'start' && left.x === 8 && right.anchor === 'end' && right.x === 192, 'left and right anchor at the text box edges');
  const top = labelLayout(shape({ kind: 'text', w: 200, h: 100, text: 'one\ntwo', size: 10 }), estimate);
  ok(top.y0 === 14 && top.anchor === 'start', "a 'top' kind starts at the top of its text box (4 + 10)");
  const frame = labelLayout(shape({ kind: 'frame', w: 400, h: 300, text: 'Title' }), estimate);
  ok(frame.y0 < 0, "a frame's title is above the frame");
  const xml = shapeMarkup(s, estimate);
  const spans = parse(xml).els.filter((e) => e.name === 'tspan');
  ok(spans.length === 2 && spans[0].attrs.x === '100' && spans[0].attrs.y === '47' && spans[1].attrs.y === '60', 'the markup has one tspan per line at the layout\'s positions');
  ok(parse(xml).els.find((e) => e.name === 'text')!.attrs['text-anchor'] === 'middle', 'and the layout\'s anchor');
  const wrapped = shape({ w: 100, h: 100, text: 'the quick brown fox jumps over the lazy dog' });
  ok(JSON.stringify(linesOf(shapeMarkup(wrapped, estimate))) === JSON.stringify(labelLayout(wrapped, estimate).lines), 'the drawn lines are exactly the layout\'s lines');
  ok(labelLayout(shape({}), estimate).lines.length === 0, 'no text, no lines');
}

H('sticky notes shrink to fit');
{
  const long = 'A sticky note with rather a lot to say for itself, more than fits at the usual size, so it has to shrink. '.repeat(2);
  const fit = labelLayout(shape({ kind: 'sticky', w: 160, h: 160, text: long }), estimate);
  ok(fit.size < 16 && fit.size >= 8, `long text shrinks below 16 px (to ${fit.size.toFixed(2)})`);
  ok(fit.lines.length * fit.lineHeight <= 136, 'and then fits the text box');
  ok(Math.abs(Math.log(fit.size / 16) / Math.log(0.9) - Math.round(Math.log(fit.size / 16) / Math.log(0.9))) < 1e-9, 'the size is a whole number of 0.9 steps');
  const short = labelLayout(shape({ kind: 'sticky', w: 160, h: 160, text: 'Short' }), estimate);
  ok(short.size === 16, 'text that fits keeps its size');
  const floor = labelLayout(shape({ kind: 'sticky', w: 160, h: 160, text: long.repeat(40) }), estimate);
  ok(floor.size === 8, 'text that can never fit stops at the 8 px floor');
  ok(floor.lines.length * floor.lineHeight > 136, 'and overflows there (the floor wins over the fit)');
  const tiny = labelLayout(shape({ kind: 'sticky', w: 160, h: 160, size: 5, text: long.repeat(40) }), estimate);
  ok(tiny.size === 5, 'a size already under the floor is left alone, never raised');
  const rect = labelLayout(shape({ kind: 'rect', w: 160, h: 160, size: 16, text: long.repeat(4) }), estimate);
  ok(rect.size === 16, 'only sticky notes shrink: a rectangle keeps its size');
  const fs = parse(shapeMarkup(shape({ kind: 'sticky', w: 160, h: 160, text: long }), estimate)).els.find((e) => e.name === 'text')!.attrs['font-size'];
  ok(Number(fs) === Math.round(fit.size * 100) / 100, 'the markup uses the shrunken size');
  const t0 = Date.now();
  labelLayout(shape({ kind: 'sticky', w: 13, h: 13, size: 400, text: 'word '.repeat(100000) }), estimate);
  ok(Date.now() - t0 < 3000, 'a huge label on a tiny note still lays out promptly');
}

H('hostile values never become markup');
{
  let bad = 0, n = 0;
  const note = (xml: string, what: string) => {
    n++;
    const v = verdict(xml);
    if (v !== null) { bad++; console.log(`  FAIL  ${what}: ${v}`); }
    if (/<script|<foreignObject|<iframe|<img|<a |<!--|<\?|<!\[/i.test(xml)) { bad++; console.log(`  FAIL  ${what}: markup from data`); }
  };
  for (const h of HOSTILE) {
    for (const key of ['text', 'fill', 'stroke', 'color', 'kind', 'id', 'dash', 'align', 'sw', 'size', 'opacity', 'rot', 'w', 'x', 'bold', 'extra']) {
      note(shapeMarkup(shape({ text: 'T', [key]: h }), estimate), `shape ${key}`);
      note(pageSvg({ id: h, name: h, bg: h, shapes: [shape({ text: 'T', [key]: h })] }, route, estimate, { bg: h, title: h, desc: h }).svg, `page shape ${key}`);
    }
    for (const key of ['text', 'stroke', 'color', 'id', 'start', 'end', 'dash', 'route', 'sw', 'size', 'labelAt']) {
      note(edgeMarkup(edge({ text: 'T', [key]: h }), straight(0, 0, 100, 50), estimate, h), `edge ${key}`);
    }
    // the same string as every field of the route
    const r = { a: h, b: h, d: h, flat: h, da: h, db: h, label: h, box: h } as unknown as Routed;
    note(edgeMarkup(edge({ text: h }), r, estimate), 'a route made of strings');
    note(pageSvg({ id: 'p', name: 'n', shapes: [edge({ text: h })] }, () => r, estimate).svg, 'a page with a route made of strings');
  }
  ok(bad === 0, `${n} renders with a hostile string in each field in turn: only our elements and attributes, no script, no handler, no url(`);

  // The text is not just harmless, it is INTACT: what a reader sees is what was typed.
  const typed = '<script>alert("1")</script> & \'co\'';
  ok(linesOf(shapeMarkup(shape({ w: 2000, text: typed }), estimate)).join('') === typed, 'a label of markup is drawn as those very characters');
  ok(linesOf(edgeMarkup(edge({ text: 'a<b>&c' }), straight(0, 0, 100, 0), estimate)).join('') === 'a<b>&c', 'an edge label too');
  const doc = parse(pageSvg({ id: 'p', name: 'n', shapes: [] }, route, estimate, { title: '</title><script>x', desc: 'a & b' }).svg).els;
  ok(doc.find((e) => e.name === 'title')!.text === '</title><script>x' && doc.find((e) => e.name === 'desc')!.text === 'a & b', 'title and desc are text');

  const secret = 'ZZ-id-or-kind-marker';
  const leak = pageSvg({ id: secret, name: secret, shapes: [shape({ id: secret, kind: secret, text: 'T' }), edge({ id: secret, from: { el: secret, x: 0, y: 0 }, start: secret, end: secret, route: secret })] }, route, estimate).svg
    + shapeMarkup(shape({ id: secret, kind: secret }), estimate) + edgeMarkup(edge({ id: secret, start: secret, end: secret }), straight(0, 0, 9, 9), estimate);
  ok(!leak.includes(secret), 'id, kind, tip names, the route style and the page id and name never reach the output');
  ok(!/style=|href|foreignObject|<script|\son[a-z]+=/i.test(leak), 'no style, href, foreignObject, script or event attribute in ordinary output');
}

H('edges: the route');
{
  const r = straight(0, 0, 100, 50);
  const els = parse(edgeMarkup(edge({}), r, estimate)).els;
  const a = els[0].attrs;
  ok(els[0].name === 'path' && a.d === 'M0 0L100 50', "the router's path data is written as it is");
  ok(a.fill === 'none' && a['stroke-linejoin'] === 'round' && a['stroke-linecap'] === 'round' && a['stroke-width'] === '1.5', 'unfilled, round joins and caps, default width');
  ok(parse(edgeMarkup(edge({ dash: 'dashed', sw: 2 }), r, estimate)).els[0].attrs['stroke-dasharray'] === '8 6', 'dashed');
  ok(parse(edgeMarkup(edge({ dash: 'dotted', sw: 2 }), r, estimate)).els[0].attrs['stroke-dasharray'] === '0 4.4', 'dotted');
  ok(parse(edgeMarkup(edge({ stroke: 'url(#x)' }), r, estimate)).els[0].attrs.stroke === '#5B6B82', 'a rejected stroke falls back to the edge default');
  const curve = { ...r, d: 'M0 0C10 0 20 -5.5 30 1e1Z' };
  ok(parse(edgeMarkup(edge({}), curve, estimate)).els[0].attrs.d === curve.d, 'a cubic route passes');

  const hostileD = [
    'M0 0"/><script>alert(1)</script><path d="', 'M0 0L10 10" onload="alert(1)', 'url(#x)', 'M0 0 <', 'M0 0 & L1 1', "M0 0'",
    'M0 0A5 5 0 0 1 10 10', 'M0 0H10', 'M0 0\nL10 10', 'M NaN 0', 'M0 0LInfinity 5', 'M0 0;L1 1', `M0 0${C(0)}`, 'javascript:1', '',
  ];
  for (const d of hostileD) {
    const xml = edgeMarkup(edge({}), { ...r, d }, estimate);
    const got = parse(xml).els[0]?.attrs.d;
    ok(verdict(xml) === null && got === 'M0 0L100 50', `a route of ${JSON.stringify(d.slice(0, 28))} is not written: the path is rebuilt from the polyline`);
  }
  for (const d of [undefined, null, 42, {}, ['M0 0']]) {
    ok(parse(edgeMarkup(edge({}), { ...r, d } as unknown as Routed, estimate)).els[0].attrs.d === 'M0 0L100 50', `a route that is ${JSON.stringify(d)} is rebuilt too`);
  }
  const elbow = { ...r, d: '<', flat: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: NaN, y: 3 }, { x: 50, y: 50 }, { x: 100, y: 50 }] };
  ok(parse(edgeMarkup(edge({}), elbow, estimate)).els[0].attrs.d === 'M0 0L50 0L50 50L100 50', 'the rebuilt path follows the polyline and skips a broken point');
  good(edgeMarkup(edge({ text: 'x' }), {} as Routed, estimate), 'an empty route object still draws well-formed markup');
  good(edgeMarkup(edge({ text: 'x' }), null as unknown as Routed, estimate), 'no route at all still draws well-formed markup');
  good(edgeMarkup(edge({ text: 'x', start: 'dot', end: 'triangle' }), { ...r, a: { x: NaN, y: 0 }, b: { x: 1, y: Infinity }, da: { x: 0, y: 0 }, db: { x: NaN, y: NaN }, label: { x: NaN, y: NaN }, box: { x: NaN, y: 0, w: -1, h: Infinity } }, estimate), 'broken ends, directions, label point and box still draw finite markup');
}

H('edges: tips');
{
  const r = straight(0, 0, 100, 0);
  const paths = (over: Record<string, unknown>) => parse(edgeMarkup(edge(over), r, estimate)).els.filter((e) => e.name === 'path');
  ok(paths({}).length === 2, "defaults: nothing at the start, an arrow at the end");
  ok(paths({ start: 'none', end: 'none' }).length === 1, "'none' at both ends draws only the route");
  for (const tip of ['arrow', 'triangle', 'dot', 'diamond', 'bar']) {
    const end = paths({ start: 'none', end: tip });
    const start = paths({ start: tip, end: 'none' });
    ok(end.length === 2 && start.length === 2 && end[1].attrs.d.length > 8 && start[1].attrs.d !== end[1].attrs.d, `'${tip}' draws one path at whichever end it is on`);
  }
  ok(paths({ start: 'arrow', end: 'arrow' }).length === 3, 'a tip at each end');
  for (const tip of ['spike', '', 'ARROW', 'constructor', '__proto__', 7, null, {}]) {
    ok(paths({ start: tip, end: tip }).length === 1, `an unknown tip (${JSON.stringify(tip)}) draws nothing`);
  }
  // Geometry, on a horizontal route from (0,0) to (100,0): sw 1.5 gives the 8 px minimum length.
  ok(paths({ end: 'arrow' })[1].attrs.d === 'M92 4L100 0L92 -4', 'the end arrow is an open V with its point at b, opening back along the route');
  ok(paths({ start: 'arrow', end: 'none' })[1].attrs.d === 'M8 -4L0 0L8 4', 'the start arrow has its point at a and opens INTO the route: it points out of the start');
  ok(paths({ end: 'arrow' })[1].attrs.fill === 'none', 'an arrow is strokes, not a filled head');
  const tri = paths({ end: 'triangle', stroke: '#ff0000' })[1].attrs;
  ok(tri.d === 'M100 0L92 4L92 -4Z' && tri.fill === '#ff0000', 'a triangle is closed and filled with the stroke colour');
  ok(paths({ end: 'bar' })[1].attrs.d === 'M100 4L100 -4', 'a bar is a stroke across the end');
  ok(paths({ end: 'diamond' })[1].attrs.d === 'M100 0L96 2.56L92 0L96 -2.56Z', 'a diamond sits behind the end point');
  ok(paths({ end: 'dot' })[1].attrs.d === 'M94.4 0A2.8 2.8 0 1 0 100 0A2.8 2.8 0 1 0 94.4 0Z', 'a dot is a circle touching the end point, drawn as a path');
  ok(paths({ end: 'arrow', sw: 5 })[1].attrs.d === 'M80 10L100 0L80 -10', 'tip length is 4 stroke widths once that is over 8');
  ok(paths({ end: 'arrow', dash: 'dashed' })[1].attrs['stroke-dasharray'] === undefined, 'a tip on a dashed edge is not dashed');
  const down = straight(0, 0, 0, 100);
  ok(parse(edgeMarkup(edge({ end: 'arrow' }), down, estimate)).els[1].attrs.d === 'M-4 92L0 100L4 92', 'a tip follows the direction the route arrives in');
  const noDir = { ...down, da: undefined, db: undefined } as unknown as Routed;
  ok(parse(edgeMarkup(edge({ end: 'arrow' }), noDir, estimate)).els[1].attrs.d === 'M-4 92L0 100L4 92', 'with no direction given, it is taken from the polyline');
}

H('edges: the label');
{
  const r = straight(0, 0, 400, 0);
  const els = parse(edgeMarkup(edge({ text: 'yes', end: 'none' }), r, estimate)).els;
  const plate = els.find((e) => e.name === 'rect')!;
  const text = els.find((e) => e.name === 'text')!;
  ok(els.map((e) => e.name).join() === 'path,rect,text,tspan', 'route, then the plate, then the text over it');
  ok(plate.attrs.fill === '#FFFFFF' && Number(plate.attrs.rx) > 0, 'the plate is white by default, with rounded corners');
  ok(Math.abs(Number(plate.attrs.x) + Number(plate.attrs.width) / 2 - 200) < 0.011 && Math.abs(Number(plate.attrs.y) + Number(plate.attrs.height) / 2) < 0.011, 'the plate is centred on the label point');
  ok(Number(plate.attrs.width) >= estimate('yes', 13, false), 'and is at least as wide as the words');
  ok(text.attrs['text-anchor'] === 'middle' && els.find((e) => e.name === 'tspan')!.attrs.x === '200', 'the text is centred on it');
  ok(parse(edgeMarkup(edge({ text: 'yes' }), r, estimate, '#101820')).els.find((e) => e.name === 'rect')!.attrs.fill === '#101820', 'a given plate colour is used');
  ok(parse(edgeMarkup(edge({ text: 'yes' }), r, estimate, 'url(#p)')).els.find((e) => e.name === 'rect')!.attrs.fill === '#FFFFFF', 'a rejected plate colour falls back to white');
  const long = linesOf(edgeMarkup(edge({ text: 'a rather long connector label that has to wrap onto more lines' }), r, estimate));
  ok(long.length > 1 && long.every((l) => estimate(l, 13, false) <= 160), 'a long label wraps to 160 px');
  ok(parse(edgeMarkup(edge({}), r, estimate)).els.every((e) => e.name !== 'rect' && e.name !== 'text'), 'no label, no plate');
  const faded = parse(edgeMarkup(edge({ text: 'x', opacity: 0.25 }), r, estimate)).els;
  ok(faded[0].name === 'g' && faded[0].attrs.opacity === '0.25' && faded.length === 6, 'opacity fades route, tip and label as one group');
}

H('pageSvg and itemsBounds');
{
  const empty = pageSvg({ id: 'p', name: 'n', shapes: [] }, route, estimate);
  good(empty.svg, 'an empty page is a valid SVG');
  ok(empty.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="-24 -24 48 48" width="48" height="48"'), 'small, around the origin, with no NaN in the viewBox');
  ok(parse(empty.svg).roots === 1 && parse(empty.svg).els.length === 1, 'one root and nothing in it');
  ok(itemsBounds({ id: 'p', name: 'n', shapes: [] }, route) === null, 'an empty page has no bounds');
  good(pageSvg({ id: 'p', name: 'n', shapes: [] }, route, estimate, { pad: 0 }).svg, 'an empty page with no padding is still valid');
  ok(pageSvg({ id: 'p', name: 'n', shapes: [] }, route, estimate, { pad: 0 }).box.w === 1, 'and still has a size');
  for (const pad of [NaN, -5, Infinity, 'x']) {
    ok(pageSvg({ id: 'p', name: 'n', shapes: [] }, route, estimate, { pad: pad as number }).box.w === 48, `a pad of ${String(pad)} is the default`);
  }
  good(pageSvg({ id: 'p', name: 'n' } as unknown as Page, route, estimate).svg, 'a page with no item list is a valid empty SVG');
  good(pageSvg({ id: 'p', name: 'n', shapes: [null, 7, 'x', shape({})] } as unknown as Page, route, estimate).svg, 'entries that are not items are skipped');

  const a = shape({ id: 'a', x: 100, y: 200, w: 140, h: 80, text: 'A' });
  const b = shape({ id: 'b', kind: 'ellipse', x: 400, y: 200, w: 100, h: 60 });
  const e = edge({ id: 'e', from: { el: 'a', x: 240, y: 240 }, to: { el: 'b', x: 400, y: 230 } });
  const page: Page = { id: 'p', name: 'n', shapes: [a, e, b] };
  const all = pageSvg(page, route, estimate);
  good(all.svg, 'a page of two shapes and an edge is well-formed');
  ok(JSON.stringify(all.box) === JSON.stringify({ x: 76, y: 176, w: 448, h: 128 }), 'the box is the items\' bounds grown by 24');
  ok(all.svg.includes('viewBox="76 176 448 128" width="448" height="128"'), 'and is the viewBox and the size');
  ok(JSON.stringify(itemsBounds(page, route)) === JSON.stringify({ x: 100, y: 200, w: 400, h: 80 }), 'itemsBounds is the same box without the padding');
  const order = parse(all.svg).els.filter((x) => x.depth === 1).map((x) => x.name + (x.attrs.transform ?? ''));
  ok(order.join('|') === 'gtranslate(100 200)|path|path|gtranslate(400 200)', 'items are drawn in array order, shapes placed by a translate');
  ok(JSON.stringify(pageSvg(page, route, estimate, { pad: 0 }).box) === JSON.stringify({ x: 100, y: 200, w: 400, h: 80 }), 'pad 0 is the bare bounds');

  const onlyB = pageSvg(page, route, estimate, { ids: new Set(['b']) });
  ok(JSON.stringify(onlyB.box) === JSON.stringify({ x: 376, y: 176, w: 148, h: 108 }) && count(onlyB.svg, 'g') === 1 && count(onlyB.svg, 'path') === 1, 'with ids, only those items are drawn and measured');
  const both = pageSvg(page, route, estimate, { ids: new Set(['a', 'b']) });
  ok(count(both.svg, 'g') === 2 && count(both.svg, 'path') === 2, 'an edge between two chosen shapes is NOT drawn unless it is chosen itself');
  ok(count(pageSvg(page, route, estimate, { ids: new Set(['a', 'b', 'e']) }).svg, 'path') === 4, 'and is when it is');
  const none = pageSvg(page, route, estimate, { ids: new Set(['nope']) });
  ok(verdict(none.svg) === null && none.box.w === 48 && parse(none.svg).els.length === 1, 'a selection that matches nothing is a valid small SVG');
  ok(itemsBounds(page, route, new Set()) === null, 'and has no bounds');
  let routed = 0;
  pageSvg(page, (x) => { routed++; return route(x); }, estimate);
  ok(routed === 1, 'the router is asked for each edge once');
  routed = 0;
  pageSvg(page, (x) => { routed++; return route(x); }, estimate, { ids: new Set(['a']) });
  ok(routed === 0, 'and not at all for an edge that is not drawn');

  const rot = shape({ id: 'r', x: 0, y: 0, w: 100, h: 50, rot: 90 });
  const rp = pageSvg({ id: 'p', name: 'n', shapes: [rot] }, route, estimate, { pad: 0 });
  ok(rp.svg.includes('<g transform="translate(0 0) rotate(90 50 25)">'), 'a rotated shape turns about its centre');
  ok(JSON.stringify(rp.box) === JSON.stringify({ x: 25, y: -25, w: 50, h: 100 }), 'and its bounds are the rotated box');
  for (const r0 of [0, 360, undefined, NaN, 'x']) {
    ok(!pageSvg({ id: 'p', name: 'n', shapes: [shape({ rot: r0 })] }, route, estimate).svg.includes('rotate'), `rot ${String(r0)} writes no rotate`);
  }
  ok(pageSvg({ id: 'p', name: 'n', shapes: [shape({ rot: -33.333 })] }, route, estimate).svg.includes('rotate(-33.33 70 40)'), 'a fractional rotation is rounded to 2 decimals');

  const frame = shape({ id: 'f', kind: 'frame', x: 0, y: 0, w: 400, h: 300, text: 'Section' });
  ok(JSON.stringify(itemsBounds({ id: 'p', name: 'n', shapes: [frame] }, route)) === JSON.stringify({ x: 0, y: -22, w: 400, h: 322 }), "a frame's bounds include its title above it");
  ok(JSON.stringify(itemsBounds({ id: 'p', name: 'n', shapes: [{ ...frame, text: '' }] }, route)) === JSON.stringify({ x: 0, y: 0, w: 400, h: 300 }), 'an untitled frame is just its box');
  const fr = itemsBounds({ id: 'p', name: 'n', shapes: [{ ...frame, rot: 180 }] }, route)!;
  ok(Math.abs(fr.y) < 1e-6 && Math.abs(fr.h - 322) < 1e-6, 'a frame turned upside down has its title below: the title box rotates with it');
  ok(JSON.stringify(itemsBounds({ id: 'p', name: 'n', shapes: [shape({ x: 0, y: 0, w: 100, h: 50, text: 'inside' })] }, route)) === JSON.stringify({ x: 0, y: 0, w: 100, h: 50 }), 'a label inside its shape adds nothing to the bounds');

  const eb = itemsBounds({ id: 'p', name: 'n', shapes: [edge({ from: { x: 0, y: 0 }, to: { x: 100, y: 0 } })] }, route)!;
  ok(JSON.stringify(eb) === JSON.stringify({ x: -8, y: -8, w: 116, h: 16 }), "an edge's bounds are the route's box grown by the tip length");
  const thick = itemsBounds({ id: 'p', name: 'n', shapes: [edge({ sw: 5, from: { x: 0, y: 0 }, to: { x: 100, y: 0 } })] }, route)!;
  ok(thick.y === -20 && thick.h === 40, 'which follows the stroke width');
  const nb = itemsBounds({ id: 'p', name: 'n', shapes: [edge({})] }, () => ({ ...straight(0, 0, 50, 50), box: { x: NaN, y: 0, w: 1, h: 1 } }))!;
  ok(JSON.stringify(nb) === JSON.stringify({ x: -8, y: -8, w: 66, h: 66 }), 'a route with a broken box is measured from its polyline instead');

  const dressed = pageSvg(page, route, estimate, { bg: '#101820', title: 'Order flow', desc: 'Two steps & an arrow' });
  const els = parse(dressed.svg).els;
  ok(els[1].name === 'title' && els[1].text === 'Order flow' && els[2].name === 'desc' && els[2].text === 'Two steps & an arrow', 'title and desc come first, so the picture is named');
  ok(els[3].name === 'rect' && els[3].attrs.fill === '#101820' && els[3].attrs.x === '76' && els[3].attrs.width === '448', 'then the background, covering the viewBox');
  ok(els[0].attrs.role === 'img', 'the root says it is an image');
  for (const bg of [null, undefined, 'url(x)', 'red;', 42]) {
    ok(count(pageSvg({ id: 'p', name: 'n', shapes: [] }, route, estimate, { bg: bg as string }).svg, 'rect') === 0, `bg ${JSON.stringify(bg)} draws no background`);
  }
  const lab = pageSvg({ id: 'p', name: 'n', shapes: [edge({ text: 'go' })] }, route, estimate, { bg: '#101820' });
  ok(parse(lab.svg).els.filter((x) => x.name === 'rect')[1].attrs.fill === '#101820', "an edge label's plate takes the background colour");
  ok(count(pageSvg({ id: 'p', name: 'n', shapes: [] }, route, estimate, { title: '', desc: '' }).svg, 'title') === 0, 'an empty title is not written');
}

H('a seeded fuzz of random pages');
{
  function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const PAGES = Number(process.env.PAGES ?? 400);
  const SEED = Number(process.env.SEED ?? 20261130);
  const kinds = [...Object.keys(KINDS), 'edge', 'mystery', '__proto__', '<b>'];
  const words = ['flow', 'the', 'Start', 'end?', 'a&b', '<i>', '"q"', "it's", '漢字', '한글', 'été', 'x'.repeat(60), '\n', '  ', C(0), C(0xD800), C(0xDFFF), C(0xFFFF), '😀', ']]>', '&#60;'];
  const colours = ['#fff', '#12', 'red', 'none', 'url(#a)', 'rgb(1,2,3)', 'rgb(1,2,3);', '"><svg onload=1>', 'hsl(10deg 5% 5% / 1)', 'expression(1)', 'transparent'];
  const numbers = [0, 1, -1, 0.004, 13.337, 140, 1e7, -1e7, 1e21, NaN, Infinity, -Infinity, -0];
  const tips = ['none', 'arrow', 'triangle', 'dot', 'diamond', 'bar', 'huh', '<x>'];
  const ds = ['M0 0L5 5', 'M0 0C1 1 2 2 3 3', '"><script>', 'M0 0 url(x)', '', 'M1e400 0'];

  let bad = 0, items = 0, firstBad = '';
  let digest = 0;
  for (let p = 0; p < PAGES; p++) {
    const rnd = mulberry32(SEED + p);
    const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rnd() * arr.length)];
    const maybe = <T>(f: () => T): T | undefined => (rnd() < 0.5 ? f() : undefined);
    const num = (): number => (rnd() < 0.25 ? pick(numbers) : (rnd() - 0.3) * 800);
    const any = (): unknown => pick<unknown>([pick(HOSTILE), pick(numbers), null, true, {}, [], pick(words)]);
    const text = (): string => { let s = ''; const k = Math.floor(rnd() * 14); for (let i = 0; i < k; i++) s += (rnd() < 0.15 ? pick(HOSTILE) : pick(words)) + (rnd() < 0.7 ? ' ' : ''); return s; };
    const pt = (): unknown => (rnd() < 0.1 ? any() : { x: num(), y: num() });
    const look = (): Record<string, unknown> => ({
      text: maybe(text), fill: maybe(() => pick(colours)), stroke: maybe(() => pick(colours)), color: maybe(() => pick(colours)),
      sw: maybe(num), size: maybe(num), opacity: maybe(() => rnd() * 1.5), dash: maybe(() => pick(['solid', 'dashed', 'dotted', '<'])),
      bold: maybe(() => rnd() < 0.5), align: maybe(() => pick(['left', 'center', 'right', 'justify'])),
      fillStyle: maybe(() => pick(['none', 'semi', 'solid', 'hatch', 'hatch', '<x>'])), look: maybe(() => pick(['sketch', 'sketch', 'clean'])),
      ...(rnd() < 0.15 ? { [pick(['text', 'fill', 'stroke', 'color', 'sw', 'size', 'opacity', 'dash', 'bold', 'align'])]: any() } : {}),
    });
    const routes = new Map<unknown, Routed>();
    const list: unknown[] = [];
    const count = Math.floor(rnd() * 9);
    for (let i = 0; i < count; i++) {
      const kind = pick(kinds);
      const id = rnd() < 0.1 ? pick(HOSTILE) : `i${i}`;
      if (kind === 'edge') {
        const e = { id, kind, from: { x: num(), y: num() }, to: { x: num(), y: num() }, start: maybe(() => pick(tips)), end: maybe(() => pick(tips)), ...look() };
        routes.set(e, (rnd() < 0.08 ? any() : {
          a: pt(), b: pt(), d: pick(ds), flat: rnd() < 0.1 ? any() : Array.from({ length: Math.floor(rnd() * 5) }, pt),
          da: pt(), db: pt(), label: pt(), box: rnd() < 0.2 ? any() : { x: num(), y: num(), w: num(), h: num() },
        }) as Routed);
        list.push(e);
      } else {
        list.push({ id, kind, x: num(), y: num(), w: num(), h: num(), rot: maybe(num), ...look() });
      }
      items++;
    }
    const page = { id: 'p', name: 'n', shapes: list } as unknown as Page;
    const r = (e: Edge): Routed => routes.get(e)!;
    const ids = rnd() < 0.3 ? new Set(list.filter(() => rnd() < 0.5).map((it) => (it as Item).id)) : undefined;
    const opts = { ids, pad: maybe(num), bg: maybe(() => pick(colours)), title: maybe(text), desc: maybe(text) };
    let out: { svg: string; box: Box };
    try {
      out = pageSvg(page, r, estimate, opts);
      const again = pageSvg(page, r, estimate, opts);
      const b = itemsBounds(page, r, ids);
      const v = verdict(out.svg)
        ?? (parse(out.svg).roots !== 1 ? 'more than one root' : null)
        ?? (again.svg !== out.svg ? 'not deterministic' : null)
        ?? ([out.box.x, out.box.y, out.box.w, out.box.h].every(Number.isFinite) && out.box.w > 0 && out.box.h > 0 ? null : 'a box that is not finite and positive')
        ?? (b === null || [b.x, b.y, b.w, b.h].every(Number.isFinite) ? null : 'itemsBounds is not finite');
      if (v !== null) { bad++; firstBad ||= `page ${p} (SEED=${SEED}): ${v}`; }
      for (let i = 0; i < out.svg.length; i += 7) digest = (Math.imul(digest, 31) + out.svg.charCodeAt(i)) | 0;
    } catch (err) {
      bad++;
      firstBad ||= `page ${p} (SEED=${SEED}) threw: ${(err as Error).stack}`;
    }
  }
  ok(bad === 0, `${PAGES} random pages (${items} items, seed ${SEED}): every one well-formed, one root, finite, safe and repeatable${firstBad ? ` -> ${firstBad}` : ''}`);
  ok(items > PAGES * 2, 'the fuzz really made items');
  console.log(`        digest ${digest >>> 0} (the same on every run of this seed)`);
}

H('determinism');
{
  const build = (): Page => ({
    id: 'p', name: 'n', shapes: [
      shape({ id: 'a', kind: 'sticky', text: 'Remember the milk, and the bread, and whatever else was on the list', x: 0, y: 0, w: 160, h: 160 }),
      shape({ id: 'b', kind: 'decision', text: 'OK?', x: 300, y: 20, rot: 12 }),
      edge({ id: 'e', text: 'then', start: 'dot', end: 'triangle', dash: 'dashed', from: { x: 160, y: 80 }, to: { x: 300, y: 70 } }),
    ],
  });
  const one = pageSvg(build(), route, estimate, { title: 'T', bg: 'white' });
  const two = pageSvg(build(), route, estimate, { title: 'T', bg: 'white' });
  ok(one.svg === two.svg && JSON.stringify(one.box) === JSON.stringify(two.box), 'two equal pages give the identical string and box');
  const page = build();
  const before = JSON.stringify(page);
  pageSvg(page, route, estimate);
  itemsBounds(page, route);
  ok(JSON.stringify(page) === before, 'rendering changes nothing in the page');
  ok(shapeMarkup(build().shapes[0] as Shape, estimate) === shapeMarkup(build().shapes[0] as Shape, estimate), 'shapeMarkup repeats');
  ok(edgeMarkup(build().shapes[2] as Edge, straight(0, 0, 9, 9), estimate) === edgeMarkup(build().shapes[2] as Edge, straight(0, 0, 9, 9), estimate), 'edgeMarkup repeats');
  good(one.svg, 'and that page is well-formed');
}

H('the checker itself rejects what it should');
{
  // A checker that accepts everything would make every "well-formed" line above empty.
  const rejects: Array<[string, string]> = [
    ['<g><path d="M0 0"></g>', 'an unclosed element'],
    ['<g></path>', 'a mismatched closing tag'],
    ['<g fill=red/>', 'an unquoted attribute'],
    ["<g fill='red'/>", 'a single-quoted attribute'],
    ['<g fill="a" fill="b"/>', 'a repeated attribute'],
    ['<g>a < b</g>', 'a bare < in text'],
    ['<g>a & b</g>', 'a bare & in text'],
    ['<g fill="a&b"/>', 'a bare & in an attribute'],
    ['<g><script>x</script></g>', 'a script element'],
    ['<g onload="x"/>', 'an event attribute'],
    ['<path style="x"/>', 'a style attribute'],
    ['<path href="x"/>', 'an href'],
    ['<path fill="url(#a)"/>', 'a url() in an attribute'],
    ['<path fill="url(#bdh1)"/>', 'a hatch url() that names no pattern drawn here'],
    ['<pattern id="bdh1"/><path stroke="url(#bdh1)"/>', 'a url() anywhere but a fill'],
    ['<pattern id="bdh1"/><path fill="url(https://x/#bdh1)"/>', 'a hatch url() with an address'],
    ['<pattern id="bdh-1"/>', 'a pattern id outside [a-z0-9_]'],
    ['<path id="bdh1"/>', 'an id on anything but a pattern'],
    ['<pattern id="bdh1"/><pattern id="bdh1"/>', 'one id twice'],
    ['<pattern id="bdh1" patternTransform="translate(1 1)"/>', 'a pattern turned any other way'],
    ['<path d="M0 NaN"/>', 'NaN in an attribute'],
    ['<rect x="1px"/>', 'a number with a unit'],
    ['<g><!-- c --></g>', 'a comment'],
    ['<foreignObject/>', 'a foreignObject'],
    [`<g>${C(0)}</g>`, 'a NUL'],
    ['<g>', 'an element left open'],
  ];
  for (const [xml, what] of rejects) ok(verdict(xml) !== null, `rejects ${what}`);
  ok(verdict('<g transform="translate(1 2)"><path d="M0 0L1 1" fill="none"/><text x="1" y="-2.5">a &amp; b</text></g>') === null, 'and accepts what the writer does make');
  ok(verdict('<g><pattern id="bdh1_23fff" patternUnits="userSpaceOnUse" width="8" height="8" patternTransform="rotate(45)"><path d="M4 0V8"/></pattern><path d="M0 0" fill="url(#bdh1_23fff)"/></g>') === null, 'and a hatch, as the writer makes one');
}

H('style presets: fill styles, the Sketch look, sizes');
{
  const fnv = (str: string): string => hash32(str).toString(16).padStart(8, '0');
  const sk = (over: Record<string, unknown> = {}): Shape => shape({ id: 'golden', x: 0, y: 0, w: 140, h: 80, look: 'sketch', ...over });
  const paths = (xml: string): El[] => parse(xml).els.filter((e) => e.name === 'path');

  // ── the Sketch look
  const g1 = shapeMarkup(sk(), estimate);
  const g2 = shapeMarkup(sk(), estimate);
  const clean = shapeMarkup(sk({ look: undefined }), estimate);
  good(g1, 'a sketched rectangle is well-formed and safe');
  const ps = paths(g1);
  ok(ps.length === 3 && ps[0].attrs.d === 'M0 0H140V80H0Z' && ps[0].attrs.stroke === 'none' && ps[0].attrs.fill === '#EEF2F8',
    `its inside is the clean outline, unstroked (${JSON.stringify(ps[0]?.attrs)})`);
  ok(ps[1].attrs.fill === 'none' && ps[2].attrs.fill === 'none' && ps[1].attrs['stroke-width'] === '1.5' && ps[2].attrs['stroke-width'] === '0.9'
    && ps[1].attrs.d !== ps[2].attrs.d && ps[1].attrs.d !== 'M0 0H140V80H0Z',
    'and its line is two different hand-drawn passes, the second thinner');
  ok(g1 === g2, 'the same item sketches to the same string twice');
  // GOLDEN: the exact string for this one item. Node, Chromium and WebKit must
  // agree: only + - * / and sqrt are used, rounded to two decimals. A change
  // here redraws every sketched drawing already on disk.
  const GOLDEN_SKETCH = { head: 'M0.21 1C23.33 1.49 46.45 1.51 69.56 0.6C', fnv: 'ebfb6635' };
  ok(ps[1].attrs.d.startsWith(GOLDEN_SKETCH.head) && fnv(g1) === GOLDEN_SKETCH.fnv,
    `the sketch of the fixed rectangle is the golden one (head ${JSON.stringify(ps[1].attrs.d.slice(0, 40))}, fnv ${fnv(g1)})`);
  ok(clean !== g1 && paths(clean).length === 1, 'without the look it is drawn clean, one path');
  ok(shapeMarkup(sk({ look: 'clean' }), estimate) === clean && shapeMarkup(sk({ look: 42 }), estimate) === clean && shapeMarkup(sk({ look: '<sketch>' }), estimate) === clean,
    'any other look is clean');
  ok(shapeMarkup(sk({ id: 'another' }), estimate) !== g1, 'another item wobbles another way');
  // stays near its outline: every number in the hand-drawn passes is within a few px of the box
  const nums = (d: string): number[] => (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const xs = nums(ps[1].attrs.d).filter((_, i) => i % 2 === 0), ys = nums(ps[1].attrs.d).filter((_, i) => i % 2 === 1);
  ok(Math.min(...xs) > -4 && Math.max(...xs) < 144 && Math.min(...ys) > -4 && Math.max(...ys) < 84,
    `the hand-drawn line stays within 4 px of the outline (x ${Math.min(...xs)}…${Math.max(...xs)}, y ${Math.min(...ys)}…${Math.max(...ys)})`);
  // order: the same two items, listed both ways, draw each the same
  const A = shape({ id: 'A', kind: 'ellipse', x: 0, y: 0, look: 'sketch' }), B = shape({ id: 'B', kind: 'diamond', x: 300, y: 0, look: 'sketch' });
  const ab = pageSvg({ id: 'p', name: 'n', shapes: [A, B] }, route, estimate).svg;
  const ba = pageSvg({ id: 'p', name: 'n', shapes: [B, A] }, route, estimate).svg;
  const part = (svg: string, x: number): string => { const i = svg.indexOf(`<g transform="translate(${x} 0)">`); return svg.slice(i, svg.indexOf('</g>', i)); };
  ok(part(ab, 0) === part(ba, 0) && part(ab, 300) === part(ba, 300) && part(ab, 0).length > 100, 'a shape sketches the same wherever it is in the list');
  // every kind, sketched, with every fill style
  let kindsBad = '';
  for (const kind of Object.keys(KINDS)) {
    for (const fillStyle of [undefined, 'none', 'semi', 'solid', 'hatch']) {
      for (const dash of ['solid', 'dashed', 'dotted']) {
        const xml = shapeMarkup(shape({ id: `k-${kind}`, kind, look: 'sketch', fillStyle, dash, w: 150, h: 90 }), estimate);
        const v = verdict(xml);
        const hand = paths(xml).filter((e) => e.attrs.fill === 'none' && e.attrs.stroke !== 'none').length;
        // (integration) a freehand stroke (draw-ink) is its own line, drawn once
        // with no outline to sketch; it is still checked for safety (v)
        if (v || (KINDS[kind].sw > 0 && kind !== 'ink' && hand < 2)) kindsBad ||= `${kind}/${fillStyle}/${dash}: ${v ?? `${hand} hand-drawn passes`}`;
      }
    }
  }
  ok(!kindsBad, `every kind sketches safely with every fill style and dash, a line drawn twice where it has one${kindsBad ? ` -> ${kindsBad}` : ''}`);
  // an arc is flattened onto its ellipse, with no sine or cosine
  const runs = flatten('M0 45A70 45 0 1 1 140 45A70 45 0 1 1 0 45Z')!;
  const off = runs[0].pts.map((q) => Math.abs(((q.x - 70) / 70) ** 2 + ((q.y - 45) / 45) ** 2 - 1));
  ok(runs.length === 1 && runs[0].closed && runs[0].pts.length === 16 && Math.max(...off) < 1e-9, `an ellipse flattens to 16 points on it (worst ${Math.max(...off)})`);
  const quarter = flatten('M12 0A12 12 0 0 1 24 12')![0].pts;
  ok(quarter.length === 5 && quarter.every((q) => Math.abs(Math.sqrt((q.x - 12) ** 2 + (q.y - 12) ** 2) - 12) < 1e-9) && quarter.every((q) => q.x >= 12 - 1e-9 && q.y <= 12 + 1e-9),
    'a quarter turn stays on its quarter, the short way round');
  ok(flatten('M0 0 S1 1 2 2') === null && flatten('M0 0L1 x') === null && wobble('"><script>', 1, 1) === null, 'a path it cannot read is refused, never guessed at');
  ok(wobble('M0 0L100 0', 7, 1) === wobble('M0 0L100 0', 7, 1) && wobble('M0 0L100 0', 7, 1) !== wobble('M0 0L100 0', 8, 1), 'wobble is a function of its seed');
  // connectors: the router's line, drawn by hand; the tips stay where they were
  const er = straight(0, 0, 200, 0);
  const es = edgeMarkup(edge({ id: 'golden-e', look: 'sketch', end: 'triangle' }), er, estimate);
  const ec = edgeMarkup(edge({ id: 'golden-e', end: 'triangle' }), er, estimate);
  good(es, 'a sketched connector is well-formed and safe');
  const tipOf = (xml: string): string | undefined => paths(xml).find((e) => e.attrs.fill === '#5B6B82')?.attrs.d;
  ok(paths(es).length === 3 && tipOf(es) === tipOf(ec) && !!tipOf(es), 'a sketched connector is two passes and the same tip');
  ok(es === edgeMarkup(edge({ id: 'golden-e', look: 'sketch', end: 'triangle' }), er, estimate), 'and repeats');

  // ── fill styles
  const fillOf = (over: Record<string, unknown>): Record<string, string> => paths(shapeMarkup(shape(over), estimate))[0].attrs;
  ok(fillOf({ fillStyle: 'none' }).fill === 'none', 'none: no fill');
  ok(fillOf({ fillStyle: 'semi', fill: '#B5D8FF' }).fill === '#B5D8FF' && fillOf({ fillStyle: 'semi', fill: '#B5D8FF' })['fill-opacity'] === '0.5', 'semi: the fill at half');
  // the fill colour wins: "No fill" from the swatches empties a solid or half shape
  ok(fillOf({ fillStyle: 'solid', kind: 'frame' }).fill === 'none' && fillOf({ fillStyle: 'semi', fill: 'none' }).fill === 'none' && !('fill-opacity' in fillOf({ fillStyle: 'semi', fill: 'none' })),
    'solid or semi with no fill colour paints nothing, as "No fill" says');
  const plainRect = shapeMarkup(shape({}), estimate);
  ok(['<b>', 'gradient', 42, null, {}, 'HATCH', ''].every((f) => shapeMarkup(shape({ fillStyle: f }), estimate) === plainRect), 'an unknown fill style draws exactly as none was given');
  ok(shapeMarkup(shape({ fillStyle: 'solid' }), estimate) === plainRect, 'solid on a filled shape is what it always was');
  ok(edgeMarkup(edge({ fillStyle: 'hatch' }), er, estimate) === edgeMarkup(edge({}), er, estimate), 'a connector has no inside: its fill style is ignored');
  const hx = shapeMarkup(shape({ fillStyle: 'hatch', fill: '#FFE08A', stroke: '#1E2A3A' }), estimate);
  good(hx, 'a hatched shape is well-formed and safe');
  const pat = parse(hx).els.find((e) => e.name === 'pattern');
  const body = paths(hx).find((e) => e.depth === 0);
  ok(!!pat && body?.attrs.fill === `url(#${pat.attrs.id})` && pat.attrs.id === hatchId('s1', '#FFE08A', '#1E2A3A'),
    `a hatch is a pattern beside the shape, named by its fill (${pat?.attrs.id})`);
  ok(hatchId('s1', '#FFE08A', '#1E2A3A') !== hatchId('s2', '#FFE08A', '#1E2A3A') && hatchId('s1', '#FFE08A', '#1E2A3A') !== hatchId('s1', '#FFE08B', '#1E2A3A')
    && hatchId('s1', 'rgb(1,2,3)', 'none') !== hatchId('s1', 'rgb(1,2,30)', 'none'), 'a hatch id differs by item and by each colour');
  let hostileBad = '';
  for (const h of [...HOSTILE, 'url(#bdhx)', 'rgb(1, 2, 3)', 'hsl(10deg 5% 5% / 1)', 'red', '#ABCDEF']) {
    for (const id of [h, 'x']) {
      const one = shapeMarkup(shape({ id, fillStyle: 'hatch', fill: h, stroke: h }), estimate);
      const page = pageSvg({ id: 'p', name: 'n', shapes: [shape({ id, fillStyle: 'hatch', fill: h, stroke: h, look: 'sketch' }), shape({ id: `${id}2`, fillStyle: 'hatch', fill: h })] }, route, estimate).svg;
      const v = verdict(`<g>${one}</g>`) ?? verdict(page);
      const ids = parse(one + page).els.filter((e) => e.name === 'pattern').map((e) => e.attrs.id);
      if (v || !ids.every((x) => HATCH_ID.test(x))) hostileBad ||= `${JSON.stringify(h)}: ${v ?? ids.join(',')}`;
    }
  }
  ok(!hostileBad, `hostile colours and ids give a hatch with an id of [a-z0-9_] and nothing else${hostileBad ? ` -> ${hostileBad}` : ''}`);
  ok(!filled(lookOf(shape({ fillStyle: 'none' }))) && filled(lookOf(shape({ fill: 'none', fillStyle: 'hatch' }))) && !filled(lookOf(shape({ kind: 'frame' }))) && filled(lookOf(shape({ fillStyle: 'bogus' }))),
    'what counts as filled for hit testing follows the fill style');
  ok(!filled(lookOf(shape({ fill: 'none', fillStyle: 'semi' }))) && !filled(lookOf(shape({ fill: 'transparent', fillStyle: 'solid' }))) && filled(lookOf(shape({ fillStyle: 'semi' }))),
    'a solid or half fill style with no fill colour is hit as hollow, as it is drawn');

  // ── an older build: the keys are kept
  const doc = { format: 'bento/draw', version: 1, router: 2, docId: 'd', title: 'T', pages: [{ id: 'p', name: 'P', shapes: [
    { id: 'a', kind: 'rect', x: 0, y: 0, w: 10, h: 10, fillStyle: 'hatch', look: 'sketch', sw: 5, size: 24 },
    { id: 'b', kind: 'rect', x: 0, y: 0, w: 10, h: 10, fillStyle: 'crosshatch', look: 'watercolour', future: { x: 1 } },
  ] }] };
  const back = parseDoc(JSON.stringify(doc));
  ok(back.ok && JSON.stringify(back.doc.pages[0].shapes) === JSON.stringify(doc.pages[0].shapes) && back.repaired.length === 0,
    'parseDoc keeps fillStyle and look, known or not, and repairs nothing');

  // ── sizes are a UI over sw and size
  const r1 = shape({}); applySize(r1, 'xl');
  ok(r1.sw === 5 && r1.size === 24 && sizeOf(r1) === 'xl', `XL on a rectangle: line 5, label 24 (${r1.sw}, ${r1.size})`);
  applySize(r1, 'm');
  ok(!('sw' in r1) && !('size' in r1) && sizeOf(r1) === 'm', 'M is the kind\'s own: both keys go');
  const st = shape({ kind: 'sticky' }); applySize(st, 'l');
  ok(!('sw' in st) && st.size === 21 && sizeOf(st) === 'l', `a sticky note keeps no line and scales its words (${JSON.stringify(st)})`);
  const ed = edge({}); applySize(ed, 's');
  ok(ed.sw === 1 && ed.size === 11 && sizeOf(ed) === 's', 'S on a connector: line 1, label 11');
  ok(JSON.stringify(sizeValues(shape({}), 'l')) === '{"sw":3,"size":18}' && sizeOf(shape({ size: 15 })) === null, 'L is 3 and 18; a hand-set size is no preset');
  const fs = shape({}); applyFillStyle(fs, 'solid');
  ok(!('fillStyle' in fs) && fillStyleOf(fs) === 'solid', 'a fill style the shape already has is not written');
  applyFillStyle(fs, 'hatch');
  ok(fs.fillStyle === 'hatch', 'another one is');
  // "none" is the fill every build reads, and the swatches go on working after a fill style
  const fn = shape({ fill: '#FFE08A' }); applyFillStyle(fn, 'none');
  ok(fn.fill === 'none' && !('fillStyle' in fn) && fillStyleOf(fn) === 'none', `No fill is written as fill "none", which an older build draws hollow too (${JSON.stringify(fn)})`);
  applyFillStyle(fn, 'semi');
  ok(!('fill' in fn) && fn.fillStyle === 'semi' && fillStyleOf(fn) === 'semi' && filled(lookOf(fn)), `a fill style on a shape with no colour gives it back its kind's colour (${JSON.stringify(fn)})`);
  fn.fill = 'none'; // the "No fill" swatch
  ok(fillStyleOf(fn) === 'none' && paths(shapeMarkup(fn, estimate))[0].attrs.fill === 'none', 'and the "No fill" swatch after it empties the shape');
  fn.fill = '#B5D8FF'; // a colour swatch
  ok(fillStyleOf(fn) === 'semi' && paths(shapeMarkup(fn, estimate))[0].attrs['fill-opacity'] === '0.5', 'a colour after that is half again');
  const fz = shape({ fill: 'transparent' }); applyFillStyle(fz, 'solid');
  ok(!('fill' in fz) && fillStyleOf(fz) === 'solid', 'Solid on a transparent shape fills it with its kind\'s colour');
  // a lineless kind keeps the line its owner gave it
  const tl = shape({ kind: 'text', stroke: '#000000', sw: 1.5 }); applySize(tl, 'xl');
  ok(tl.sw === 1.5 && tl.size === 27 && sizeOf(tl) === 'xl', `XL on free text with a line keeps the line and is XL (${JSON.stringify(tl)})`);
  applySize(tl, 'm');
  ok(tl.sw === 1.5 && !('size' in tl) && sizeOf(tl) === 'm', 'and M after it still keeps the line');
  const fr = shape({ kind: 'frame' }); applyFillStyle(fr, 'hatch'); applySketch(fr, true);
  ok(!('fillStyle' in fr) && fr.look === 'sketch', 'a frame takes the Sketch look and no fill style');
  ok(JSON.stringify(readStyle({ size: '<x>', fill: 'url(x)', sketch: 'yes' })) === JSON.stringify(PLAIN) && JSON.stringify(readStyle(null)) === JSON.stringify(PLAIN),
    'a stored new-shape style that is not ours reads as plain');
  const nw = shape({}); decorate(nw, { size: 'xl', fill: 'hatch', sketch: true });
  const nt = shape({ kind: 'text' }); decorate(nt, { size: 'xl', fill: 'hatch', sketch: true });
  const np = shape({}); decorate(np, PLAIN);
  ok(nw.sw === 5 && nw.size === 24 && nw.fillStyle === 'hatch' && nw.look === 'sketch' && !('fillStyle' in nt) && !('look' in nt) && nt.size === 27
    && JSON.stringify(np) === JSON.stringify(shape({})), 'a new shape gets the viewer\'s style where it applies, and the plain style changes nothing');
}

console.log(`\n${failures ? 'FAILED' : 'PASSED'}: ${checks - failures}/${checks} checks`);
if (failures) process.exit(1);
