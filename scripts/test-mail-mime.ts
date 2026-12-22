#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail MIME rig.  node scripts/test-mail-mime.ts
//
// mail/src/mime.ts reads whatever a stranger sent. Three things are pinned:
//
//   1. WHAT A MESSAGE SAYS. Headers, addresses, charsets, the multipart tree
//      and which leaf is "the body" — each a named row with a real source.
//   2. WHAT WE SEND COMES BACK. parseMessage(buildMessage(x)) returns x, and a
//      subject cannot smuggle a header in.
//   3. HOSTILE INPUT COSTS LINEAR TIME AND NEVER THROWS. A 1MB header line, a
//      5,000-deep multipart, and 500 seeded mutations of valid messages.
//   4. WHAT AN IMPORT TAKES (screenMessage, IMPORT_CAPS): a message over a cap
//      is named by the cap it is over, just over each cap and just under it.

import assert from 'node:assert';
import { buildMbox, exportedFolders } from '../mail/src/mail-export.ts';
import {
  parseMessage, summarize, splitMbox, looksLikeMbox, bytesToBinary, binaryToBytes,
  decodeWords, parseAddressList, buildMessage, screenMessage, IMPORT_CAPS, type Outgoing,
} from '../mail/src/mime.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const eq = (a: unknown, b: unknown, m: string) => {
  let same = true;
  try { assert.deepStrictEqual(a, b); } catch { same = false; }
  ok(same, same ? m : `${m}\n        got  ${JSON.stringify(a)}\n        want ${JSON.stringify(b)}`);
};
const H = (s: string) => console.log(`\n=== ${s} ===`);

const utf8 = (s: string) => bytesToBinary(new TextEncoder().encode(s));
const b64 = (bin: string) => btoa(bin);
const crlf = (s: string) => s.replace(/\n/g, '\r\n');
const str = (u8: Uint8Array) => bytesToBinary(u8);
const JP = '\x1b$B$3$s$K$A$O\x1b(B';       // こんにちは in ISO-2022-JP

H('simple ascii');
{
  const p = parseMessage(crlf(
`From: Alice Example <Alice@Example.COM>
To: bob@example.org
Subject: Hello   there
Date: Mon, 30 Nov 2026 10:00:00 +0000
Message-ID: <abc@example.com>

Hi Bob,
see you.
`));
  eq(p.from, [{ name: 'Alice Example', addr: 'alice@example.com' }], 'From: name and lowercased address');
  eq(p.to, [{ name: '', addr: 'bob@example.org' }], 'To: a bare address');
  eq(p.subject, 'Hello there', 'subject, whitespace collapsed');
  eq(p.date, Date.UTC(2026, 10, 30, 10, 0, 0), 'date');
  eq(p.messageId, 'abc@example.com', 'message id without <>');
  eq(p.text, 'Hi Bob,\nsee you.', 'body is text/plain; the transport line break is not part of it');
  eq([p.html, p.calendar, p.attachments, p.inline], ['', [], [], []], 'nothing else is invented');
  eq(p.headers[0], ['From', 'Alice Example <Alice@Example.COM>'], 'headers keep the name and value as written');
  eq(p.headers.length, 5, 'all five headers, in order');
}

H('folded headers');
{
  const p = parseMessage(crlf(
`Subject: a long
 subject that
\tfolds
References: <one@x>
 <two@x>
\t<three@x>
In-Reply-To: <three@x> (comment)
To: a@x.org,
 "B, Mr" <b@x.org>

body`));
  eq(p.subject, 'a long subject that folds', 'subject unfolds across space and tab continuations');
  eq(p.references, ['one@x', 'two@x', 'three@x'], 'references unfold into three ids');
  eq(p.inReplyTo, 'three@x', 'in-reply-to is the first id');
  eq(p.to.map(a => a.addr), ['a@x.org', 'b@x.org'], 'a folded address list');
  eq(p.headers[0][1], 'a long subject that\tfolds', 'the raw value drops the line breaks and keeps the whitespace');
}

H('RFC 2047 encoded words');
{
  eq(decodeWords('=?utf-8?B?' + b64(utf8('héllo')) + '?='), 'héllo', 'B word');
  eq(decodeWords('=?ISO-8859-1?Q?caf=E9_au_lait?='), 'café au lait', 'Q word, underscore is a space');
  eq(decodeWords('=?utf-8?Q?a?= =?utf-8?Q?b?=  \t =?utf-8?Q?c?='), 'abc', 'whitespace between adjacent words is dropped');
  eq(decodeWords('=?utf-8?Q?a?= b =?utf-8?Q?c?='), 'a b c', 'but not around plain text');
  const split = '=?UTF-8?B?' + b64('caf\xc3') + '?= =?UTF-8?B?' + b64('\xa9!') + '?=';
  eq(decodeWords(split), 'café!', 'a multibyte char split across two B words joins at the byte level');
  eq(decodeWords('=?iso-2022-jp?B?' + b64(JP) + '?='), 'こんにちは', 'iso-2022-jp');
  eq(decodeWords('=?x-no-such-charset?Q?caf=E9?='), 'café', 'unknown charset falls back to latin1');
  eq(decodeWords('=?utf-8*en?q?lang?='), 'lang', 'RFC 2231 language suffix on the charset');
  eq(decodeWords('=?utf-8?X?nope?= and =?broken'), '=?utf-8?X?nope?= and =?broken', 'malformed words stay literal');
  eq(decodeWords('plain'), 'plain', 'plain text passes through');
  const p = parseMessage(
    'From: =?UTF-8?B?' + b64(utf8('Zoë')) + '?= =?UTF-8?Q?_M=C3=BCller?= <z@x.de>\n' +
    'To: "=?iso-8859-1?Q?Andr=E9?=" <a@x.fr>\n' +
    'Subject: Re: =?UTF-8?Q?=E2=9C=93?= =?UTF-8?Q?_done?=\n\nx');
  eq(p.from, [{ name: 'Zoë Müller', addr: 'z@x.de' }], 'B and Q words in a display name');
  eq(p.to, [{ name: 'André', addr: 'a@x.fr' }], 'an encoded word inside quotes (not legal, very common)');
  eq(p.subject, 'Re: ✓ done', 'subject mixes plain text and words');
  eq(parseMessage(utf8('Subject: naïve raw\n\nx')).subject, 'naïve raw', 'raw 8-bit UTF-8 in a header');
  eq(parseMessage('Subject: na\xefve raw\n\nx').subject, 'naïve raw', 'raw 8-bit latin1 in a header');
}

H('address list edge cases');
{
  const A = (s: string) => parseAddressList(s);
  eq(A('"Doe, John" <JD@x.org>, jane@y.org'), [{ name: 'Doe, John', addr: 'jd@x.org' }, { name: '', addr: 'jane@y.org' }], 'a comma inside a quoted name');
  eq(A('"a \\"quoted\\" one" <q@x.org>'), [{ name: 'a "quoted" one', addr: 'q@x.org' }], 'escaped quotes');
  eq(A('pete@x.org (Pete (the) Great)'), [{ name: 'Pete (the) Great', addr: 'pete@x.org' }], 'a nested comment names a bare address');
  eq(A('undisclosed-recipients:;'), [], 'an empty group');
  eq(A('Team: a@x.org, Bee <b@x.org>;, c@x.org'), [{ name: '', addr: 'a@x.org' }, { name: 'Bee', addr: 'b@x.org' }, { name: '', addr: 'c@x.org' }], 'a group, then another address');
  eq(A('<only@x.org>'), [{ name: '', addr: 'only@x.org' }], 'angle address with no name');
  eq(A('Routed <@a.org,@b.org:user@c.org>'), [{ name: 'Routed', addr: 'user@c.org' }], 'obsolete source route');
  eq(A(' , ,a@x.org,, '), [{ name: '', addr: 'a@x.org' }], 'empty list members');
  eq(A(''), [], 'empty');
  ok(A('"unterminated <a@x.org>').length <= 1, 'an unterminated quote swallows the rest and does not throw');
  eq(A('Broken <b@x.org'), [{ name: 'Broken', addr: 'b@x.org' }], 'a missing >');
  eq(A('=?utf-8?q?J=C3=B6rg?= <j@x.de>'), [{ name: 'Jörg', addr: 'j@x.de' }], 'encoded word name');
}

H('multipart/alternative');
{
  const p = parseMessage(crlf(
`Content-Type: multipart/alternative; boundary="b1"

preamble is ignored
--b1
Content-Type: text/plain

plain one
--b1
Content-Type: text/html; charset=utf-8

<p>html</p>
--b1
Content-Type: text/plain

plain two

--b1--
epilogue is ignored
`));
  eq(p.text, 'plain two\n', 'the LAST text/plain wins');
  eq(p.html, '<p>html</p>', 'the last text/html');
  eq(p.attachments.length, 0, 'alternatives are not attachments');
}

H('multipart/related with cid');
{
  const png = '\x89PNG\r\n\x1a\n\x00\x01\xff';
  const p = parseMessage(crlf(
`Content-Type: multipart/related; boundary=rel; type="text/html"

--rel
Content-Type: text/html

<img src="cid:logo@x">
--rel
Content-Type: image/png
Content-ID: <logo@x>
Content-Transfer-Encoding: base64

`) + b64(png) + crlf(`
--rel
Content-Type: image/gif; name="loose.gif"
Content-Transfer-Encoding: base64

R0lG
--rel--
`));
  eq(p.html, '<img src="cid:logo@x">', 'html root');
  eq(p.text, '', 'no plain text');
  eq(p.inline.map(x => [x.type, x.cid, str(x.bytes)]), [['image/png', 'logo@x', png]], 'the cid part is inline, bytes exact');
  eq(p.attachments.map(x => [x.type, x.filename, str(x.bytes)]), [['image/gif', 'loose.gif', 'GIF']], 'a part without a cid is an attachment');
}

H('nested mixed → alternative → related');
{
  const p = parseMessage(crlf(
`Content-Type: multipart/mixed; boundary=mix

--mix
Content-Type: multipart/alternative; boundary=alt

--alt
Content-Type: text/plain

plain
--alt
Content-Type: multipart/related; boundary=rel

--rel
Content-Type: text/html

<b>rich</b>
--rel
Content-Type: image/png
Content-ID: <i1>
Content-Disposition: inline; filename="i.png"

PNGDATA
--rel--
--alt--
--mix
Content-Type: application/pdf
Content-Disposition: attachment; filename="report.pdf"
Content-Transfer-Encoding: base64

JVBERi0=
--mix
Content-Type: message/rfc822

Subject: inner
Content-Type: multipart/mixed; boundary=inner

--inner
Content-Type: text/plain

inner part
--inner--
--mix--
`));
  eq(p.text, 'plain', 'text from the alternative');
  eq(p.html, '<b>rich</b>', 'html found inside the related');
  eq(p.inline.map(x => [x.cid, x.filename, x.disposition, str(x.bytes)]), [['i1', 'i.png', 'inline', 'PNGDATA']], 'inline image');
  eq(p.attachments.map(x => [x.type, x.filename, x.disposition]), [['application/pdf', 'report.pdf', 'attachment'], ['message/rfc822', '', '']], 'pdf, then the forwarded message as one opaque part');
  eq(str(p.attachments[0].bytes), '%PDF-', 'pdf bytes decoded');
  ok(str(p.attachments[1].bytes).startsWith('Subject: inner'), 'the rfc822 part is carried whole');
}

H('attachment filenames');
{
  const one = (headers: string) => parseMessage(crlf(
`Content-Type: multipart/mixed; boundary=b

--b
${headers}

x
--b--
`)).attachments[0];
  const cont = one(`Content-Type: application/octet-stream
Content-Disposition: attachment;
 filename*0*=UTF-8''%E3%81%93%E3%82%93;
 filename*2=".txt";
 filename*1*=%E3%81%AB%E3%81%A1%E3%81%AF`);
  eq(cont.filename, 'こんにちは.txt', 'RFC 2231 continuation, sections out of order, mixed encoded and quoted');
  eq(one(`Content-Type: application/x-y\nContent-Disposition: attachment; filename*=iso-8859-1'fr'caf%E9.txt; filename="fallback.txt"`).filename,
     'café.txt', "filename* with charset'lang' beats filename");
  eq(one(`Content-Type: application/x-y; name="=?UTF-8?B?${b64(utf8('résumé.pdf'))}?="`).filename, 'résumé.pdf', 'RFC 2047 in content-type name');
  eq(one(`Content-Type: application/x-y\nContent-Disposition: attachment; filename="..\\\\..\\\\etc/pass\x00wd"`).filename, '....etcpasswd', 'NULs and path separators are stripped');
  eq(one(`Content-Type: Application/X-Y; Name=plain.bin; X-Thing="a;b"`).params, { name: 'plain.bin', 'x-thing': 'a;b' }, 'params: lowercased keys, quoted semicolons');
  eq(one(`Content-Type: application/x-y`).type, 'application/x-y', 'type is lowercased');
}

H('transfer encodings and charsets');
{
  const body = (ct: string, cte: string, data: string) => parseMessage(`Content-Type: ${ct}\r\nContent-Transfer-Encoding: ${cte}\r\n\r\n${data}`);
  eq(body('text/plain; charset=iso-8859-1', 'quoted-printable', 'caf=E9 =\r\nau lait=\r\n').text, 'café au lait', 'QP iso-8859-1 with soft line breaks');
  eq(body('text/plain; charset=iso-8859-1', 'BASE64', b64('caf\xe9')).text, 'café', 'base64 iso-8859-1');
  eq(body('text/plain; charset="UTF-8"', 'quoted-printable', 'na=C3=AFve =E2=9C=93').text, 'naïve ✓', 'QP utf-8');
  eq(body('text/plain; charset=utf-8', 'base64', b64(utf8('naïve ✓'))).text, 'naïve ✓', 'base64 utf-8');
  eq(body('text/plain; charset=iso-2022-jp', 'base64', b64(JP)).text, 'こんにちは', 'base64 iso-2022-jp');
  eq(body('text/plain; charset=ISO-2022-JP', 'quoted-printable', JP.replace(/\x1b/g, '=1B').replace(/=1B\(B$/, '=1B(B')).text, 'こんにちは', 'QP iso-2022-jp');
  eq(body('text/plain; charset=iso-2022-jp', '7bit', JP).text, 'こんにちは', '7bit iso-2022-jp');
  eq(body('text/plain; charset=utf-8', '8bit', utf8('ünï')).text, 'ünï', '8bit utf-8');
  eq(body('text/plain; charset=shift_jis', '8bit', '\x82\xb1\x82\xf1').text, 'こん', 'shift_jis');
  eq(body('text/plain; charset=koi8-r', '8bit', '\xf0\xd2\xc9').text, 'При', 'koi8-r');
  eq(body('text/plain; charset=windows-1251', '8bit', '\xcf\xf0\xe8').text, 'При', 'windows-1251');
  eq(body('text/plain; charset=gb2312', '8bit', '\xc4\xe3\xba\xc3').text, '你好', 'gb2312');
  eq(body('text/plain; charset=big5', '8bit', '\xa7\x41\xa6\x6e').text, '你好', 'big5');
  eq(body('text/plain; charset=euc-kr', '8bit', '\xbe\xc8\xb3\xe7').text, '안녕', 'euc-kr');
  eq(body('text/plain; charset=x-mystery', '8bit', 'caf\xe9 \x93q\x94').text, 'café “q”', 'unknown charset → windows-1252');
  eq(body('text/plain', 'quoted-printable', 'a=ZZb =\r\n=4 end= \r\nx  \r\ny=20\r\n=').text, 'a=ZZb =4 endx\ny \n', 'malformed =XY stays literal; trailing padding goes, =20 stays');
  eq(body('text/plain', 'base64', ' aGVs\r\n bG8*gd29y\tbGQ').text, 'hello world', 'base64 with whitespace, junk and no padding');
  eq(str(binaryToBytes(body('text/plain; charset=latin1', 'base64', 'YQ==YmM=').text)), 'abc', 'base64 with padding in the middle');
  const h = body('text/html; charset=utf-8', '7bit', '<p>only html</p>');
  eq([h.text, h.html], ['', '<p>only html</p>'], 'a top-level text/html fills html and leaves text empty');
}

H('missing closing boundary');
{
  const p = parseMessage(
`Content-Type: multipart/mixed; boundary="open"

--open
Content-Type: text/plain

first
--open
Content-Type: application/zip
Content-Transfer-Encoding: base64

UEsDBA==`);
  eq(p.text, 'first', 'the first part is intact');
  eq(p.attachments.map(x => str(x.bytes)), ['PK\x03\x04'], 'the unterminated last part runs to the end');
  const none = parseMessage('Content-Type: multipart/mixed; boundary=never\n\njust text\n');
  eq(none.text, 'just text', 'a multipart whose boundary never appears is read as text');
  eq(parseMessage('Content-Type: multipart/mixed\n\nno boundary param\n').text, 'no boundary param', 'so is one with no boundary parameter');
  const fake = parseMessage('Content-Type: multipart/mixed; boundary=ab\n\n--ab\n\nline\n--abc is not a delimiter\n--ab--\n');
  eq(fake.text, 'line\n--abc is not a delimiter', 'a longer line that merely starts with the boundary does not split');
}

H('no headers at all');
{
  const p = parseMessage('Just some words.\nNo header: in sight? Well.\n');
  eq(p.text, 'Just some words.\nNo header: in sight? Well.', 'the whole source is a text/plain body');
  eq(p.headers, [], 'and there are no headers');
  eq([p.from, p.subject, p.date, p.messageId], [[], '', null, ''], 'fields are empty, date is null');
  eq(parseMessage('').text, '', 'the empty string');
  eq(parseMessage('\n\nbody after blank lines').text, 'body after blank lines', 'leading blank lines');
  eq(parseMessage('Subject: only headers').subject, 'only headers', 'headers and no body');
  const gap = parseMessage('Subject: s\nthis line is not a header\nmore\n');
  eq([gap.subject, gap.text], ['s', 'this line is not a header\nmore'], 'a missing blank line starts the body at the first non-header');
}

H('bare LF');
{
  const src =
`From: a@x.org
Subject: lf
 folded
Content-Type: multipart/mixed; boundary=b

--b
Content-Type: text/plain

one
two
--b
Content-Type: application/x-bin

raw
--b--
`;
  const lf = parseMessage(src), cr = parseMessage(crlf(src));
  eq(lf.text, 'one\ntwo', 'LF source');
  eq([cr.text, cr.subject, cr.attachments.length], [lf.text, lf.subject, lf.attachments.length], 'CRLF source reads the same');
  eq(lf.subject, 'lf folded', 'folding with bare LF');
}

H('text/calendar');
{
  const ics = 'BEGIN:VCALENDAR\nMETHOD:REQUEST\nSUMMARY:Café\nEND:VCALENDAR';
  const p = parseMessage(crlf(
`Subject: Invitation
Content-Type: multipart/mixed; boundary=m

--m
Content-Type: multipart/alternative; boundary=a

--a
Content-Type: text/plain

You are invited.
--a
Content-Type: text/calendar; charset="utf-8"; method=request
Content-Transfer-Encoding: base64

${b64(utf8(crlf(ics)))}
--a--
--m
Content-Type: application/ics; name="invite.ics"
Content-Disposition: attachment; filename="invite.ics"

BEGIN:VCALENDAR
END:VCALENDAR
--m--
`));
  eq(p.calendar[0], { method: 'REQUEST', text: ics }, 'method uppercased, text charset-decoded with LF line ends');
  eq(p.calendar[1], { method: '', text: 'BEGIN:VCALENDAR\nEND:VCALENDAR' }, 'application/ics is a calendar too');
  eq(p.text, 'You are invited.', 'the calendar alternative does not replace the text');
  eq(p.attachments.map(x => x.filename), ['invite.ics'], 'only the attached .ics is an attachment');
  eq(summarize(crlf('Content-Type: text/calendar; method=REPLY\n\nBEGIN:VCALENDAR')).cal, true, 'summarize flags a top-level calendar');
}

H('date forms');
{
  const D = (s: string) => parseMessage(`Date: ${s}\n\nx`).date;
  const T = Date.UTC(2026, 10, 30, 15, 4, 5);
  eq(D('Mon, 30 Nov 2026 15:04:05 +0000'), T, 'RFC 5322');
  eq(D('30 Nov 2026 15:04:05 +0000'), T, 'no weekday');
  eq(D('Mon, 30 Nov 2026 16:04:05 +0100'), T, 'positive offset');
  eq(D('Mon, 30 Nov 2026 09:34:05 -0530'), T, 'negative half-hour offset');
  eq(D('Mon, 30 Nov 2026 15:04:05 GMT'), T, 'GMT');
  eq(D('Mon, 30 Nov 2026 15:04:05 UT'), T, 'UT');
  eq(D('Mon, 30 Nov 2026 10:04:05 EST'), T, 'EST');
  eq(D('Mon, 30 Nov 2026 11:04:05 EDT'), T, 'EDT');
  eq(D('Mon, 30 Nov 2026 07:04:05 PST'), T, 'PST');
  eq(D('Mon, 30 Nov 2026 15:04:05 K'), T, 'a military zone is +0000');
  eq(D('Mon, 30 Nov 2026 07:04:05 -0800 (PST)'), T, 'a trailing comment');
  eq(D('Mon,30 Nov 2026 15:04:05+0000'), T, 'missing spaces');
  eq(D('30 Nov 26 15:04:05 +0000'), T, 'two-digit year below 50 is 20xx');
  eq(D('1 Jan 99 00:00 +0000'), Date.UTC(1999, 0, 1), 'two-digit year from 50 is 19xx, seconds optional');
  eq(D('Mon Nov 30 15:04:05 2026'), T, 'asctime');
  eq(D('2026-11-30T15:04:05Z'), T, 'ISO 8601');
  eq(D('Thu, 29 Feb 2024 23:59:60 +0000'), Date.UTC(2024, 2, 1), 'a leap second rolls over');
  eq([D('yesterday'), D('32 Nov 2026 10:00:00 +0000'), D('30 Nov 2026 25:00:00 +0000'), D('')], [null, null, null, null], 'unparseable → null');
  eq(summarize('Date: nonsense\n\nx').date, 0, 'summarize reports 0');
}

H('summarize');
{
  const s = summarize(crlf(
`From: "Ann" <ANN@x.org>
To: b@x.org, C <c@x.org>
Subject: =?utf-8?q?S=C3=BCmmary?=
Date: 30 Nov 2026 15:04:05 +0000
Message-ID: <m3@x>
References: <m1@x> <m2@x>
In-Reply-To: <m2@x>
Content-Type: multipart/mixed; boundary=b

--b
Content-Type: text/html

<html><head><title>T</title><style>p{color:red}</style></head><body><!-- hidden -->
<p>Tom &amp; Jerry&nbsp;&#8212; 1 &lt; 2 <a href="x>y">link</a><script>alert(1)</script></p></body></html>
--b
Content-Type: application/pdf

x
--b--
`));
  eq(s, {
    from: 'ann@x.org', fromName: 'Ann', to: ['b@x.org', 'c@x.org'], subject: 'Sümmary', date: Date.UTC(2026, 10, 30, 15, 4, 5),
    snippet: 'Tom & Jerry — 1 < 2 link', msgid: 'm3@x', refs: ['m1@x', 'm2@x'], att: 1, cal: false,
  }, 'every field; the html snippet drops tags, comments, style and script, and decodes entities');
  const long = summarize('Subject: s\n\n' + 'word  \n'.repeat(100));
  ok(long.snippet.length <= 140 && long.snippet.startsWith('word word word'), 'a text snippet is at most 140 chars, whitespace collapsed');
  eq(summarize('').from, '', 'no From → empty string');
  eq(summarize('In-Reply-To: <a@x>\n\nx').refs, ['a@x'], 'refs falls back to in-reply-to');
}

H('mbox');
{
  const lf =
`From alice@x.org Mon Nov 30 10:00:00 2026
From: alice@x.org
Subject: one

Line.
>From the start
>>From quoted
> From untouched
From inside is not a separator here

From bob@x.org Mon Nov 30 11:00:00 2026
From: bob@x.org
Subject: two

Second.
`;
  const m = splitMbox(lf);
  eq(m.length, 2, 'two messages; "From " inside a paragraph does not split');
  eq(m[0], 'From: alice@x.org\nSubject: one\n\nLine.\nFrom the start\n>From quoted\n> From untouched\nFrom inside is not a separator here\n',
     '>From un-escaped one level, the From_ line and the terminating blank line dropped');
  eq(m[1], 'From: bob@x.org\nSubject: two\n\nSecond.\n', 'second message');
  const c = splitMbox(crlf(lf));
  eq(c, m.map(crlf), 'CRLF mbox splits the same and keeps its line ends');
  eq(c.map(x => parseMessage(x).subject), ['one', 'two'], 'each piece parses');
  eq([looksLikeMbox(lf), looksLikeMbox(crlf(lf)), looksLikeMbox('\n' + lf)], [true, true, true], 'looksLikeMbox: yes');
  eq([looksLikeMbox(m[0]), looksLikeMbox(''), looksLikeMbox('From here on it is prose.\nNothing more.\n')], [false, false, false], 'looksLikeMbox: no');
  eq(splitMbox(m[1]), [m[1]], 'a single message that is not an mbox comes back whole');
  eq(splitMbox(' \n'), [], 'blank input is no messages');
  eq(parseMessage(lf).subject, 'one', 'parseMessage tolerates a leading From_ line');
}

H('mbox export: what splitMbox reads back is the source, byte for byte');
{
  const sources = [
    'From: alice@x.org\nSubject: one\nDate: Mon, 30 Nov 2026 10:00:00 +0000\n\nLine.\n\nFrom the start of a paragraph\n>From quoted once\n>>From twice\n',
    crlf('From: "Bob" <bob@x.org>\nSubject: two\n\n\nFrom after a blank line\n'),
    'From: c@x.org\nSubject: three\n\nBytes: \u00e9\u00ff\u0000 and no newline at the end',
  ];
  const stored = sources.map((raw, i) => ({ id: `m${i}`, raw, sum: { ...summarize(raw), date: 1_800_000_000_000 - i * 1000 }, flags: {}, labels: [], added: 0 }));
  const mbox = buildMbox(stored);
  eq(looksLikeMbox(mbox), true, 'the export reads as an mbox');
  const back = splitMbox(mbox);
  eq(back.length, 3, 'three messages come back');
  // oldest first, so the third source comes back first
  eq(back[0], sources[2] + '\n', 'a source with no final newline gains exactly one');
  eq(back.slice(1), [sources[1], sources[0]], 'every other source comes back exactly, ">From" and CRLF included');
  eq(mbox.split('\n').filter((l) => l.startsWith('From ')).map((l) => l.split(' ')[1]), ['c@x.org', 'bob@x.org', 'alice@x.org'], 'each From_ line carries the sender\'s bare address');
  eq(exportedFolders({ folders: [{ id: 'a', name: 'Inbox', role: 'inbox', messages: [] }, { id: 'b', name: 'Trash', role: 'trash', messages: [] }, { id: 'c', name: 'Spam', role: 'spam', messages: [] }, { id: 'd', name: 'Mine', messages: [] }] } as never).map((f) => f.id), ['a', 'd'], 'the whole-mailbox export leaves out Trash and Spam');
}

H('buildMessage round-trips');
{
  const bytes = new Uint8Array(256 * 5);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7 + (i >> 8)) & 0xff;
  const ics = 'BEGIN:VCALENDAR\nMETHOD:REQUEST\nSUMMARY:Déjeuner 🍱\nEND:VCALENDAR\n';
  const full: Outgoing = {
    from: { name: 'Zoë “Zed” Müller', addr: 'zoe@example.de' },
    to: [{ name: 'Doe, John', addr: 'john@example.org' }, { name: '', addr: 'bare@example.org' }, { name: '田中太郎', addr: 'tanaka@example.jp' }],
    cc: [{ name: 'Plain Name', addr: 'cc@example.org' }],
    subject: 'Ünïcödé subject that is long enough to need more than one encoded word — 日本語のテキスト 🍱 done',
    text: 'Hello,\n\nFrom here on: naïve café = 100% ✓\n.dot line\ntrailing space \n\ttab\tline\t\n' + 'x'.repeat(200) + '\nend\n',
    date: Date.UTC(2026, 10, 30, 12, 34, 56),
    messageId: 'given-id@example.de',
    inReplyTo: 'parent@example.org',
    references: ['root@example.org', 'parent@example.org'],
    calendar: { method: 'REQUEST', text: ics },
    attachments: [
      { filename: 'bytes.bin', type: 'application/octet-stream', bytes },
      { filename: 'とても長い日本語のファイル名がここにあります — résumé final (v2).pdf', type: 'application/pdf', bytes: new Uint8Array([37, 80, 68, 70]) },
      { filename: '', type: 'image/png', bytes: new Uint8Array(0) },
    ],
  };
  const raw = buildMessage(full);
  const p = parseMessage(raw);
  eq(p.from, [full.from], 'from (unicode name)');
  eq(p.to, full.to, 'to (quoted, bare, CJK)');
  eq(p.cc, full.cc, 'cc');
  eq(p.subject, full.subject, 'unicode subject across several encoded words');
  eq(p.text, full.text, 'text, byte for byte');
  eq(p.date, full.date, 'date');
  eq([p.messageId, p.inReplyTo, p.references], [full.messageId, full.inReplyTo, full.references], 'message id, in-reply-to, references');
  eq(p.calendar, [full.calendar], 'calendar part with its method');
  eq(p.attachments.map(a => [a.filename, a.type, a.disposition]), full.attachments!.map(a => [a.filename, a.type, 'attachment']), 'attachment names and types');
  ok(p.attachments.every((a, i) => str(a.bytes) === str(full.attachments![i].bytes)), 'attachment bytes identical');
  eq([p.html, p.inline], ['', []], 'nothing extra');

  const lines = raw.split('\r\n');
  ok(!/[^\x00-\x7f]/.test(raw), 'the source is pure ASCII');
  ok(!/\r(?!\n)|(?<!\r)\n/.test(raw), 'every line ends CRLF');
  const headEnd = lines.indexOf('');
  ok(lines.slice(0, headEnd).every(l => l.length <= 78), 'top-level header lines are at most 78 columns');
  ok(lines.every(l => l.length <= 78), 'and so is every other line');
  ok(lines.slice(headEnd).every(l => !l.startsWith('From ')), 'no body line starts "From "');
  ok(p.headers.some(h => h[0] === 'MIME-Version' && h[1] === '1.0'), 'MIME-Version');
  const top = (m: Outgoing) => (parseMessage(buildMessage(m)).headers.find(h => h[0] === 'Content-Type') ?? ['', ''])[1].split(';')[0];
  const base: Outgoing = { from: { name: '', addr: 'a@host.example' }, to: [{ name: '', addr: 'b@x.org' }], subject: 's', text: 't' };
  eq([top(base), top({ ...base, calendar: full.calendar }), top({ ...base, calendar: full.calendar, attachments: full.attachments }), top({ ...base, attachments: full.attachments })],
     ['text/plain', 'multipart/alternative', 'multipart/mixed', 'multipart/mixed'], 'structure: plain / alternative / mixed');

  const a = parseMessage(buildMessage(base)), b = parseMessage(buildMessage(base));
  ok(/^[0-9a-f]{32}@host\.example$/.test(a.messageId) && a.messageId !== b.messageId, 'a generated Message-ID is random and uses the From domain');
  ok(a.date !== null && Math.abs(a.date - Date.now()) < 5000, 'a missing date is now');
  eq([a.text, a.to, a.cc, a.references, a.inReplyTo], ['t', base.to, [], [], ''], 'the minimal message round-trips');
  for (const text of ['', '\n', 'no newline', 'two\n\n', 'мир '.repeat(60), ' lead and trail ', '=?utf-8?q?not_a_word?=']) {
    const r = parseMessage(buildMessage({ ...base, text, subject: text.trim() }));
    ok(r.text === text && r.subject === text.trim().replace(/\s+/g, ' '), `text and subject ${JSON.stringify(text.slice(0, 24))} round-trip`);
  }
  eq(parseMessage(buildMessage({ ...base, text: 'a\r\nb\rc' })).text, 'a\nb\nc', 'CRLF and CR in outgoing text come back as LF');

  const evil = parseMessage(buildMessage({
    ...base,
    from: { name: 'Eve\r\nBcc: victim@x.org', addr: 'eve@x.org>\r\nBcc: <victim@x.org' },
    subject: 'hi\r\nBcc: victim@x.org\r\n\r\nbody',
    messageId: 'id@x>\r\nBcc: victim@x.org',
    attachments: [{ filename: 'a"\r\nBcc: victim@x.org', type: 'text/plain\r\nBcc: victim@x.org', bytes: new Uint8Array(1) }],
  }));
  eq([evil.bcc, evil.headers.filter(h => h[0].toLowerCase() === 'bcc')], [[], []], 'line breaks in any field cannot inject a header');
  eq([evil.text, evil.subject], ['t', 'hi Bcc: victim@x.org body'], 'and cannot end the header block early');
}

H('binary helpers');
{
  const all = new Uint8Array(256);
  for (let i = 0; i < 256; i++) all[i] = i;
  const s = bytesToBinary(all);
  ok(s.length === 256 && [...s].every((ch, i) => ch.charCodeAt(0) === i), 'bytesToBinary maps all 256 values to their char codes');
  eq(binaryToBytes(s), all, 'binaryToBytes brings all 256 back');
  const big = new Uint8Array(20 * 1024 * 1024);
  for (let i = 0; i < big.length; i += 4099) big[i] = i & 0xff;
  const bs = bytesToBinary(big);
  ok(bs.length === big.length, '20MB converts without overflowing the stack');
  const back = binaryToBytes(bs);
  let same = back.length === big.length;
  for (let i = 0; i < big.length && same; i += 4099) same = back[i] === big[i];
  ok(same, 'and round-trips');
  eq(bytesToBinary(new Uint8Array(0)), '', 'empty');
}

H('hostile sizes stay fast');
{
  const timed = (name: string, limit: number, f: () => void) => {
    const t0 = performance.now();
    let threw = false;
    try { f(); } catch { threw = true; }
    const ms = performance.now() - t0;
    ok(!threw && ms < limit, `${name} — ${ms.toFixed(0)}ms (limit ${limit}ms)`);
  };
  const MB = 1 << 20;
  const lines: Array<[string, string]> = [
    ['plain run', 'a'.repeat(MB)],
    ['unterminated encoded words', '=?utf-8?q?'.repeat(MB / 10)],
    ['encoded words with spaces', '=?utf-8?q?a b '.repeat(MB / 14) + '?='],
    ['real encoded words', '=?utf-8?q?ab?= '.repeat(MB / 15)],
    ['angle brackets', '<'.repeat(MB)],
    ['open comments', '('.repeat(MB)],
    ['quotes', '"a" '.repeat(MB / 4)],
    ['commas and colons', ',:;'.repeat(MB / 3)],
    ['semicolons and equals', ';a*0*=%;b="'.repeat(MB / 11)],
    ['spaces', ' '.repeat(MB)],
  ];
  for (const [name, v] of lines) {
    for (const h of ['Subject', 'To', 'Content-Type', 'Date', 'References']) {
      timed(`1MB ${h}: ${name}`, 1000, () => { parseMessage(`${h}: ${v}\r\n\r\nbody`); summarize(`${h}: ${v}\r\n\r\nbody`); });
    }
  }
  timed('1MB line with no header at all', 1000, () => parseMessage('x'.repeat(MB)));
  timed('1MB html of open tags, as a snippet', 1000, () => summarize('Content-Type: text/html\n\n' + '<a "'.repeat(MB / 4)));

  let deep = '';
  for (let i = 0; i < 5000; i++) deep += `Content-Type: multipart/mixed; boundary=b${i}\r\n\r\n--b${i}\r\n`;
  deep += 'Content-Type: text/plain\r\n\r\ndeep\r\n';
  for (let i = 4999; i >= 0; i--) deep += `--b${i}--\r\n`;
  let p = parseMessage('');
  timed('5,000-level nested multipart', 1000, () => { p = parseMessage(deep); });
  eq([p.text, p.attachments.length, p.attachments[0]?.type], ['', 1, 'multipart/mixed'], 'past the depth cap the rest is one opaque part');
  let same = '';
  for (let i = 0; i < 5000; i++) same += 'Content-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\n';
  timed('5,000 levels reusing one boundary', 1000, () => parseMessage(same + 'x\r\n--b--\r\n'));
  timed('100,000 empty parts', 2000, () => parseMessage('Content-Type: multipart/mixed; boundary=b\n\n' + '--b\n'.repeat(100000)));
}

H('seeded fuzz — parseMessage never throws');
{
  let seed = 0x5eed1234;
  const rnd = (n: number) => {              // mulberry32
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) % n);
  };
  const corpus = [
    buildMessage({
      from: { name: 'Zoë', addr: 'z@x.de' }, to: [{ name: 'Doe, John', addr: 'j@x.org' }], subject: 'Ünï 日本',
      text: 'héllo\nworld\n', date: 0, messageId: 'fuzz@x', calendar: { method: 'REQUEST', text: 'BEGIN:VCALENDAR\n' },
      attachments: [{ filename: 'ä b.txt', type: 'text/plain', bytes: new Uint8Array([1, 2, 3]) }],
    }),
    crlf('From: a@x (c)\nTo: g: b@x;\nSubject: =?utf-8?q?a?= =?utf-8?b?YQ==?=\nDate: Mon, 30 Nov 2026 10:00:00 EST\n' +
      'Content-Type: multipart/related; boundary="r"\n\n--r\nContent-Type: text/html; charset=iso-2022-jp\n' +
      'Content-Transfer-Encoding: quoted-printable\n\n<p>=1B$B$3=1B(B&amp;</p>\n--r\nContent-Type: image/png\nContent-ID: <c>\n' +
      "Content-Disposition: inline; filename*0*=utf-8''%E3%81; filename*1=\"x\"\nContent-Transfer-Encoding: base64\n\nAAEC\n--r--\n"),
    'From x Mon\nSubject: mbox\n\n>From a\n\nFrom y Tue\nSubject: two\n\nb\n',
  ];
  const junk = ['=?', '?=', '=', '--', '\r', '\n', '\r\n\r\n', ';', ':', '"', '<', '>', '(', ')', '\\', '%', "'", '*', '\x00', '\xff', '\x1b$B',
    'Content-Type: multipart/mixed; boundary=', '--r', '=?utf-8?b?', 'charset=', 'boundary="', '*0*='];
  let threw = 0, first = '';
  const N = 500;
  for (let n = 0; n < N; n++) {
    let s = corpus[rnd(corpus.length)];
    for (let k = 1 + rnd(8); k > 0; k--) {
      const at = rnd(s.length + 1);
      const op = rnd(5);
      if (op === 0) s = s.slice(0, at) + s.slice(at + 1 + rnd(40));
      else if (op === 1) s = s.slice(0, at) + junk[rnd(junk.length)] + s.slice(at);
      else if (op === 2) s = s.slice(0, at) + String.fromCharCode(rnd(256)) + s.slice(at + 1);
      else if (op === 3) { const len = rnd(60); s = s.slice(0, at) + s.slice(at, at + len) + s.slice(at); }
      else s = s.slice(0, at);
    }
    try {
      const p = parseMessage(s);
      assert.ok(typeof p.text === 'string' && typeof p.html === 'string' && Array.isArray(p.attachments));
      assert.ok(p.attachments.every(a => !/[\x00/\\]/.test(a.filename)));
      summarize(s); splitMbox(s); looksLikeMbox(s); parseAddressList(s); decodeWords(s);
    } catch (e) {
      threw++;
      if (!first) first = `case ${n}: ${String(e)}`;
    }
  }
  ok(threw === 0, `${N} mutated messages: none throws, every result is well-formed${first ? ' — ' + first : ''}`);
}


H('screenMessage: what an import takes, cap by cap');
{
  const hdr = (n: number) => 'From: a@x\r\n' + 'X-H: v\r\n'.repeat(n - 1) + '\r\nbody\r\n';
  const nest = (n: number) => {
    let m = 'Content-Type: text/plain\r\n\r\nleaf\r\n';
    for (let d = 0; d < n; d++) m = `Content-Type: multipart/mixed; boundary="b${d}"\r\n\r\n--b${d}\r\n${m}--b${d}--\r\n`;
    return 'From: a@x\r\n' + m;
  };
  const parts = (n: number) => 'From: a@x\r\nContent-Type: multipart/mixed; boundary="p"\r\n\r\n' + '--p\r\nContent-Type: text/plain\r\n\r\nx\r\n'.repeat(n) + '--p--\r\n';
  const line = (n: number) => 'From: a@x\r\nX-L: ' + 'a'.repeat(n - 5) + '\r\n\r\nb\r\n';
  const folded = (n: number) => 'From: a@x\r\nX-L: a' + '\r\n aaaaaaaaa'.repeat(n) + '\r\n\r\nb\r\n';
  eq(screenMessage(crlf('From: a@x\nSubject: hi\n\nbody\n')), '', 'ordinary mail is taken');
  eq([screenMessage(hdr(IMPORT_CAPS.headers)), screenMessage(hdr(IMPORT_CAPS.headers + 1)), screenMessage(hdr(10_000))], ['', 'headers', 'headers'], '1,000 header fields are taken; 1,001 and 10,000 are not');
  eq([screenMessage(line(IMPORT_CAPS.headerLine)), screenMessage(line(IMPORT_CAPS.headerLine + 1))], ['', 'header-line'], 'a 1 MB header line is taken; one byte more is not');
  eq(screenMessage(folded(120_000)), 'header-line', 'a field folded over 120,000 lines is one field, over the cap');
  eq(screenMessage('From: a@x\r\n' + ('X-A: ' + 'a'.repeat(900_000) + '\r\n').repeat(3) + '\r\nb'), 'header-bytes', 'three 900 KB fields: each under the line cap, together over 2 MB of headers');
  eq([screenMessage(nest(IMPORT_CAPS.depth)), screenMessage(nest(IMPORT_CAPS.depth + 1)), screenMessage(nest(5000))], ['', 'depth', 'depth'], 'multiparts nested 20 deep are taken; 21 and 5,000 deep are not');
  eq([screenMessage(parts(IMPORT_CAPS.parts - 1)), screenMessage(parts(IMPORT_CAPS.parts))], ['', 'parts'], '1,000 entities (the top one and 999 parts) are taken; 1,001 are not');
  eq(screenMessage('From: a@x\r\n\r\n' + 'x'.repeat(IMPORT_CAPS.message)), 'size', 'a source over 50 MB is not');
  const t0 = performance.now();
  screenMessage(nest(5000)); screenMessage(hdr(10_000)); screenMessage(line(3_000_000)); screenMessage(parts(20_000));
  const ms = performance.now() - t0;
  ok(ms < 2000, `the hostile ones are judged in linear time (${ms.toFixed(0)} ms for all four)`);
  const noClose = 'From: a@x\r\nContent-Type: multipart/mixed; boundary="q"\r\n\r\n--q\r\nContent-Type: text/plain\r\n\r\none\r\n--q\r\n\r\ntwo\r\n';
  eq(screenMessage(noClose), '', 'a multipart with no final boundary is mail, and is taken');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
