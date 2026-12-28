#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail formatted writing rig.  node scripts/test-mail-richtext.ts
//
// mail/src/richtext.ts decides what of a paste, a stored draft or the
// composer's own body may be kept, and how it is written out:
//
//   1. the ALLOWLIST (clean): b, strong, i, em, u, a (https: or mailto:), ul,
//      ol, li, p, br, blockquote. Scripts, styles, svg, math, images, forms
//      and comments go with what they hold; anything else is unwrapped; no
//      attribute survives but a checked href. Fed hand-built trees shaped
//      like what a browser's parser makes of hostile markup (the browser rows
//      in test-mail-richtext-browser.mjs feed real parses);
//   2. the HTML SERIALIZER (toHtml): escapes every character of text and
//      checks every href again, so mXSS-shaped strings stay text;
//   3. the PLAIN TEXT (toText): *bold*, _italic_, "text <url>", list
//      markers, "> " quotes; and fromText, its way back;
//   4. mime.ts: a formatted message is multipart/alternative, plain first,
//      and parses back to the same text and HTML.

import assert from 'node:assert';
import { clean, toHtml, toText, fromText, safeHref, linkFromInput, htmlDocument, hasFormatting, type DomLike, type RNode } from '../mail/src/richtext.ts';
import { buildMessage, parseMessage } from '../mail/src/mime.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const eq = (a: unknown, b: unknown, m: string) => {
  let same = true;
  try { assert.deepStrictEqual(a, b); } catch { same = false; }
  ok(same, same ? m : `${m}\n        got  ${JSON.stringify(a)}\n        want ${JSON.stringify(b)}`);
};
const H = (s: string) => console.log(`\n=== ${s} ===`);

// ── a DOM shaped like the browser's parse, by hand
const XHTML = 'http://www.w3.org/1999/xhtml';
const SVGNS = 'http://www.w3.org/2000/svg';
type Kid = DomLike | string;
const tx = (data: string): DomLike => ({ nodeType: 3, nodeName: '#text', data, childNodes: [] });
const comment = (data: string): DomLike => ({ nodeType: 8, nodeName: '#comment', data, childNodes: [] });
function h(tag: string, attrs: Record<string, string> = {}, ...kids: Kid[]): DomLike {
  return mk(tag, XHTML, attrs, kids);
}
function mk(tag: string, ns: string, attrs: Record<string, string>, kids: Kid[], style?: DomLike['style']): DomLike {
  return {
    nodeType: 1, nodeName: tag.toUpperCase(), localName: tag, namespaceURI: ns,
    childNodes: kids.map((k) => (typeof k === 'string' ? tx(k) : k)),
    getAttribute: (n: string) => (n in attrs ? attrs[n] : null),
    style: style ?? { fontWeight: '', fontStyle: '', textDecorationLine: '' },
  };
}
const body = (...kids: Kid[]) => h('body', {}, ...kids);
const run = (...kids: Kid[]) => clean(body(...kids));
const html = (...kids: Kid[]) => toHtml(run(...kids).nodes);

H('the allowlist keeps the formatting (a paragraph is written as a <div>)');
eq(html(h('p', {}, 'a ', h('b', {}, 'bold'), ' ', h('strong', {}, 'strong'), ' ', h('i', {}, 'it'), h('em', {}, 'em'), h('u', {}, 'u'))),
  '<div>a <b>bold</b> <b>strong</b> <i>it</i><i>em</i><u>u</u></div>', 'b, strong, i, em, u are kept (strong and em as b and i)');
eq(html(h('ul', {}, h('li', {}, 'one'), h('li', {}, 'two')), h('ol', {}, h('li', {}, 'x')), h('blockquote', {}, h('p', {}, 'q')), 'a', h('br'), 'b'),
  '<ul><li>one</li><li>two</li></ul><ol><li>x</li></ol><blockquote><div>q</div></blockquote>a<br>b', 'lists, quotes and line breaks are kept');
eq(html(h('a', { href: 'https://example.com/x?y=1&z=2' }, 'site'), ' ', h('a', { href: 'mailto:a@example.com' }, 'mail')),
  '<a href="https://example.com/x?y=1&amp;z=2">site</a> <a href="mailto:a@example.com">mail</a>', 'https: and mailto: links are kept, the href escaped');

H('hostile markup');
eq(html(h('a', { href: 'javascript:alert(1)' }, 'click')), 'click', 'a javascript: link keeps its text and loses the link');
for (const bad of ['JaVaScRiPt:alert(1)', ' javascript:alert(1)', 'java\tscript:alert(1)', 'java\nscript:alert(1)', '\u0001javascript:alert(1)',
  'data:text/html,<script>alert(1)</script>', 'vbscript:x', 'http://example.com/', '//evil.example/', '/relative', 'https://user:pw@example.com/',
  'file:///etc/passwd', 'blob:https://example.com/x']) {
  eq(safeHref(bad), '', `no href from ${JSON.stringify(bad)}`);
}
eq(html(h('p', {}, 'x', h('script', {}, 'alert(1)'), h('style', {}, 'p{}'), h('noscript', {}, h('img', { src: 'https://t.example/a' })), 'y')),
  '<div>xy</div>', 'script, style and noscript go with what they hold');
eq(html(h('p', { onclick: 'alert(1)', style: 'color:red', class: 'c', id: 'i' }, h('b', { onmouseover: 'x()' }, 'b'))),
  '<div><b>b</b></div>', 'event handlers, style, class and id are dropped');
const svg = mk('svg', SVGNS, {}, [mk('a', SVGNS, { href: 'https://example.com' }, ['svg link']), mk('style', SVGNS, {}, ['*{}']), mk('script', SVGNS, {}, ['alert(1)'])]);
const s1 = run(h('p', {}, 'before', svg, 'after'));
eq(toHtml(s1.nodes), '<div>beforeafter</div>', 'svg goes with everything in it, its <a> and <style> included (they are not HTML elements)');
ok(s1.droppedMedia === 1, `and it is counted as a picture left out (${s1.droppedMedia})`);
const math = mk('math', 'http://www.w3.org/1998/Math/MathML', {}, [mk('mtext', 'http://www.w3.org/1998/Math/MathML', {}, [h('a', { href: 'https://example.com' }, 'm')])]);
eq(html(h('p', {}, 'x', math)), '<div>x</div>', 'math goes with everything in it');
const imgs = run(h('p', {}, 'a', h('img', { src: 'https://tracker.example/pixel.gif', onerror: 'alert(1)' }), h('picture', {}, h('source', { srcset: 'https://t.example/s' })), 'b'));
eq(toHtml(imgs.nodes), '<div>ab</div>', 'images and pictures are dropped');
ok(imgs.droppedMedia === 2, `and counted, so the composer can say so (${imgs.droppedMedia})`);
eq(html(h('iframe', { src: 'https://evil.example/' }, 'x'), h('object', {}, 'o'), h('embed'), h('form', {}, h('input', { value: 'v' }), h('button', {}, 'b')), h('template', {}, 't'), h('textarea', {}, 'ta')),
  '', 'frames, objects, embeds, forms, templates and textareas are dropped');
eq(html(h('p', {}, 'a', comment('<script>alert(1)</script>'), 'b')), '<div>ab</div>', 'comments are dropped');
eq(html(h('span', { style: 'x' }, 'span'), h('font', { color: 'red' }, 'font'), h('x-custom', {}, 'custom'), h('mark', {}, 'mark')), 'spanfontcustommark', 'span, font, custom and unknown elements are unwrapped');

H('fuzz: the hostile shapes of test-mail-richtext-browser.mjs, as the parser leaves them');
// What a browser's parser makes of each payload, built by hand: entities are
// already decoded in an attribute's value, svg and math children carry their
// own namespaces. The browser rig feeds the real parses, by paste and by drop.
const MATHML = 'http://www.w3.org/1998/Math/MathML';
const XLINK_JS = 'javascript:window.__fz=1';
for (const href of ['javascript:window.__fz=1', 'JaVaScRiPt:window.__fz=1', ' \tjava\tscript:x', ' javascript:x', 'java\nscript:x', '\u0001javascript:x',
  'javascript&#58;x', 'jav\tascript:x', 'vbscript:msgbox(1)', 'VBScript:msgbox(1)', 'data:text/html,<script>x</script>', 'data:text/html;base64,PHNjcmlwdD4=',
  'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9eD4=', 'data:image/svg+xml,<svg onload=x>', '/rel', 'page']) {
  const r = run(h('p', {}, h('b', {}, 'm'), h('a', { href, onclick: 'x' }, 'x')));
  eq(toHtml(r.nodes), '<div><b>m</b>x</div>', `fuzz href ${JSON.stringify(href)}: the link goes, its text stays`);
}
const onAttrs = { onerror: 'x', onload: 'x', onclick: 'x', onmouseover: 'x', style: 'background:url(https://evil.example/x)', srcdoc: '<script>x</script>', background: 'https://evil.example/t' };
eq(html(h('body', onAttrs, h('p', onAttrs, h('b', onAttrs, 'b'), ' ', h('a', { ...onAttrs, href: 'https://ok.example/' }, 'a')), h('ul', onAttrs, h('li', onAttrs, 'li')))),
  '<div><b>b</b> <a href="https://ok.example/">a</a></div><ul><li>li</li></ul>', 'fuzz on* handlers, style=url(), srcdoc and background on allowed tags: all dropped, the tags kept');
const styleUrl = mk('p', XHTML, { style: 'background:url(https://evil.example/p)' }, ['x'], { fontWeight: '', fontStyle: '', textDecorationLine: '', background: 'url(https://evil.example/p)' } as DomLike['style']);
eq(html(styleUrl), '<div>x</div>', 'fuzz a parsed style declaration with url() is never read into the tree');
eq(html(h('style', {}, '@import url(https://evil.example/i.css); p{background:url(https://evil.example/bg.png)}'), h('p', {}, 'x')), '<div>x</div>', 'fuzz <style> with @import and url() goes with its text');
eq(html(h('base', { href: 'https://evil.example/' }), h('a', { href: '/rel' }, 'x'), ' ', h('a', { href: 'https://ok.example/' }, 'z')), 'x <a href="https://ok.example/">z</a>',
  'fuzz <base href> is dropped and a relative link is not resolved against it');
eq(html(mk('svg', SVGNS, { onload: 'x' }, [mk('script', SVGNS, {}, ['x']), mk('a', SVGNS, { 'xlink:href': XLINK_JS }, [mk('text', SVGNS, {}, ['x'])])]), h('p', {}, 'y')),
  '<div>y</div>', 'fuzz <svg onload>, <svg><script> and <svg><a xlink:href=javascript:> go whole');
const mglyph = mk('math', MATHML, {}, [mk('mtext', MATHML, {}, [h('table', {}, mk('mglyph', MATHML, {}, [mk('style', MATHML, {}, [h('img', { src: 'x', onerror: 'x' })])]))])]);
eq(html(mglyph, h('p', {}, 'y')), '<div>y</div>', 'fuzz <math><mtext><table><mglyph><style><img> goes whole, its HTML table included');
eq(html(h('noscript', {}, h('p', { title: '</noscript><img src=x onerror=x>' })), h('p', {}, 'y')), '<div>y</div>',
  'fuzz mXSS <noscript><p title="</noscript><img…>">: noscript goes whole, the title is never read');
eq(html(h('form', {}, mk('math', MATHML, {}, [mk('mtext', MATHML, {}, [h('form', {}, mk('mglyph', MATHML, {}, [mk('style', MATHML, {}, [])]))])])), h('img', { src: '', onerror: 'x' }), h('p', {}, 'y')),
  '<div>y</div>', 'fuzz mXSS <form><math><mtext></form><form><mglyph><style></math><img>: form, math and img all dropped');
eq(html(h('template', {}, h('img', { src: 'x', onerror: 'x' }), h('script', {}, 'x'), h('a', { href: 'javascript:x' }, 't')), h('p', {}, 'y')), '<div>y</div>', 'fuzz <template> goes with what it holds');
const media = run(h('img', { src: 'https://evil.example/pixel' }), h('p', {}, 'y'));
ok(toHtml(media.nodes) === '<div>y</div>' && media.droppedMedia === 1, 'fuzz <img src=https://evil.example/pixel> is dropped and counted');
eq(html(h('iframe', { srcdoc: '<script>x</script>' }), h('object', { data: 'https://evil.example/o' }), h('embed', { src: 'https://evil.example/e' }),
  h('link', { rel: 'stylesheet', href: 'https://evil.example/s.css' }), h('meta', { 'http-equiv': 'refresh', content: '0;url=https://evil.example/' }), h('p', {}, 'y')),
  '<div>y</div>', 'fuzz <iframe srcdoc>, <object data>, <embed src>, <link rel=stylesheet>, <meta http-equiv=refresh> are dropped');

H('mXSS-shaped strings stay text');
const mx = ['</p><img src=x onerror=alert(1)>', '<svg><style><img src=x onerror=alert(1)></style></svg>', '<!--><script>alert(1)</script>-->',
  '"><script>alert(1)</script>', '<noscript><p title="</noscript><img src=x onerror=alert(1)>">', '&lt;script&gt;', '<math><mtext><table><mglyph><style><img src=x>'];
for (const m of mx) {
  const out = html(h('p', {}, m));
  ok(!/<(?!\/?div>)/.test(out.replace(/^<div>|<\/div>$/g, '')) && !out.includes('"'), `text ${JSON.stringify(m)} is escaped, not markup (${out})`);
}
const hrefMx = toHtml([{ tag: 'a', href: 'https://example.com/"><script>alert(1)</script>', kids: ['x'] }]);
ok(!hrefMx.includes('<script') && (hrefMx.match(/"/g) ?? []).length === 2, `an href cannot close its attribute (${hrefMx})`);
eq(toHtml([{ tag: 'a', href: 'javascript:alert(1)', kids: ['x'] }]), 'x', 'a hand-built tree cannot carry a bad href out: toHtml checks it again');
eq(toHtml([{ tag: 'script' as never, kids: ['alert(1)'] }, { tag: 'img' as never, kids: [] }]), '', 'nor a tag that is not on the list');
eq(toHtml(['a\u00a0 b']), 'a&nbsp; b', 'a no-break space stays one, so typed spacing survives');

H('structure is repaired');
eq(html(h('b', {}, h('p', {}, 'one'), h('p', {}, 'two'))), '<div>one</div><div>two</div>', 'Word\'s <b><p>…</p></b>: the paragraphs come out');
eq(html(h('div', {}, 'line one'), h('div', {}, h('div', {}, 'nested'), 'tail')), '<div>line one</div><div>nested</div><div>tail</div>', 'divs become paragraphs, nested ones flattened');
eq(html(h('h1', {}, 'Title'), h('table', {}, h('tr', {}, h('td', {}, 'a'), h('td', {}, 'b')))), '<div>Title</div><div>a b </div>', 'headings and table rows read as lines');
eq(html(h('a', { href: 'https://a.example' }, 'x', h('a', { href: 'https://b.example' }, 'y'))), '<a href="https://a.example/">xy</a>', 'a link inside a link is unwrapped');
eq(html(h('ul', {}, 'stray', h('li', {}, 'item'))), '<ul><li>stray</li><li>item</li></ul>', 'a list holds only items');
eq(html(h('li', {}, 'orphan')), '<ul><li>orphan</li></ul>', 'an item outside a list gets one');
eq(html(h('p', {}, h('b', {}, ''), h('i', {}, '  '), 'x')), '<div> x</div>', 'empty formatting is dropped');
eq(html(h('p', {}, 'a'), '\n  ', h('p', {}, 'b')), '<div>a</div><div>b</div>', 'white space between blocks is not content');
eq(html(h('p', {}, 'a  \n\t b')), '<div>a b</div>', 'outside markup has its white space folded, as it showed');
let deep: DomLike = tx('deep');
for (let i = 0; i < 5000; i++) deep = h('span', {}, deep);
const d = run(deep);
ok(toHtml(d.nodes) === '' && d.dropped > 0, 'a 5,000-deep tree is cut off, not walked into a stack overflow');

H('a word processor\'s styles are read, never kept');
const gdocs = mk('b', XHTML, { style: 'font-weight:normal', id: 'docs-internal-guid-1' }, [
  mk('span', XHTML, { style: 'font-weight:700' }, ['bold'], { fontWeight: '700' }), ' ',
  mk('span', XHTML, {}, ['italic'], { fontStyle: 'italic' }), ' ',
  mk('span', XHTML, {}, ['under'], { textDecorationLine: 'underline' }),
], { fontWeight: 'normal' });
eq(toHtml(clean(body(gdocs)).nodes), '<b>bold</b> <i>italic</i> <u>under</u>', 'Google Docs\' bold-normal wrapper is undone and its styled spans become b, i, u');

H('plain text, faithfully');
const rich: RNode[] = [
  { tag: 'p', kids: ['Hello ', { tag: 'b', kids: ['bold'] }, ' and ', { tag: 'i', kids: ['italic '] }, 'and ', { tag: 'u', kids: ['under'] }] },
  { tag: 'p', kids: ['See ', { tag: 'a', href: 'https://example.com/docs', kids: ['the docs'] }, ', ', { tag: 'a', href: 'https://example.com/', kids: ['https://example.com/'] }, ', ', { tag: 'a', href: 'mailto:ann@example.com', kids: ['Ann'] }] },
  { tag: 'ul', kids: [{ tag: 'li', kids: ['one'] }, { tag: 'li', kids: ['two', { tag: 'ol', kids: [{ tag: 'li', kids: ['inner'] }] }] }] },
  { tag: 'ol', kids: [{ tag: 'li', kids: ['first'] }, { tag: 'li', kids: ['second', { tag: 'br', kids: [] }, 'line'] }] },
  { tag: 'p', kids: [] },
  { tag: 'blockquote', kids: [{ tag: 'p', kids: ['quoted'] }, { tag: 'blockquote', kids: [{ tag: 'p', kids: ['deeper'] }] }] },
];
eq(toText(rich), [
  'Hello *bold* and _italic_ and under',
  'See the docs <https://example.com/docs>, https://example.com/, Ann <ann@example.com>',
  '- one',
  '- two',
  '  1. inner',
  '1. first',
  '2. second',
  '   line',
  '',
  '> quoted',
  '> > deeper',
].join('\n'), 'bold, italic, links, nested lists, a blank line and nested quotes');
eq(toText([{ tag: 'p', kids: [{ tag: 'b', kids: ['a ', { tag: 'b', kids: ['b'] }] }] }]), '*a b*', 'bold inside bold is marked once');
eq(toText([{ tag: 'p', kids: ['x', { tag: 'br', kids: [] }] }]), 'x', 'a trailing <br> (the editor\'s placeholder) adds no line');
eq(toText([{ tag: 'a', href: 'javascript:alert(1)', kids: ['x'] }]), 'x', 'a bad href is not written into the text either');
eq(toText([{ tag: 'p', kids: ['Thanks   '] }, { tag: 'p', kids: ['--\u00a0', { tag: 'br', kids: [] }, 'Ann'] }]), 'Thanks\n-- \nAnn',
  'trailing spaces go, but the signature line keeps its "-- " (typed, its space is a no-break space)');
const plainIn = 'Hi,\n\nthanks.\n\nOn Mon, Ann wrote:\n> first\n> > older\n>\n> last';
eq(toText(fromText(plainIn)), plainIn, 'plain text into the tree and back is unchanged, quotes included');
eq(fromText('a\n> q')[1], { tag: 'blockquote', kids: [{ tag: 'p', kids: ['q'] }] }, 'quoted lines become a quote');
ok(!hasFormatting(fromText('just\nlines')) && hasFormatting(fromText('> q')) && hasFormatting(rich), 'hasFormatting tells lines from formatting');

H('links typed into the link box');
eq(linkFromInput('example.com/a'), 'https://example.com/a', 'a bare domain gets https://');
eq(linkFromInput('ann@example.com'), 'mailto:ann@example.com', 'a bare address gets mailto:');
eq(linkFromInput('javascript:alert(1)'), '', 'a javascript: link is refused');
eq(linkFromInput('http://example.com'), '', 'plain http is refused, as in a paste');

H('the message: multipart/alternative, plain first');
const tree: RNode[] = [{ tag: 'p', kids: ['Hello ', { tag: 'b', kids: ['world'] }, ' \u00fcber'] }, { tag: 'p', kids: [{ tag: 'a', href: 'https://example.com/', kids: ['link'] }] }];
const doc = htmlDocument(tree);
const raw = buildMessage({ from: { name: 'Me', addr: 'me@example.com' }, to: [{ name: '', addr: 'you@example.com' }], subject: 'Rich', text: toText(tree), html: doc, date: Date.UTC(2026, 11, 21) });
ok(/^Content-Type: multipart\/alternative;\s+boundary="=_bento_/m.test(raw), 'the message is multipart/alternative');
const ti = raw.indexOf('Content-Type: text/plain; charset=utf-8'), hi = raw.indexOf('Content-Type: text/html; charset=utf-8');
ok(ti > 0 && hi > ti, 'with text/plain first and text/html after it, both UTF-8');
ok(/Content-Transfer-Encoding: quoted-printable/.test(raw.slice(hi)), 'the HTML part is quoted-printable, like the plain one');
const back = parseMessage(raw);
eq(back.text.replace(/\r\n/g, '\n'), 'Hello *world* \u00fcber\nlink <https://example.com/>', 'the plain part parses back');
eq(back.html.replace(/\r\n/g, '\n'), doc, 'the HTML part parses back byte for byte');
ok(back.html.includes('<b>world</b>'), 'and carries the bold');
const withAtt = buildMessage({ from: { name: '', addr: 'me@example.com' }, to: [], subject: 's', text: 't', html: doc, attachments: [{ filename: 'a.txt', type: 'text/plain', bytes: new TextEncoder().encode('x') }] });
ok(/^Content-Type: multipart\/mixed/m.test(withAtt) && withAtt.indexOf('multipart/alternative') > withAtt.indexOf('multipart/mixed'), 'with an attachment: mixed, holding the alternative');
const plainOnly = buildMessage({ from: { name: '', addr: 'me@example.com' }, to: [], subject: 's', text: 't' });
ok(!plainOnly.includes('multipart') && !plainOnly.includes('text/html'), 'a plain message stays a single text/plain part');

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
