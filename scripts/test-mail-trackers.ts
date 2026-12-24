#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail trackers and unsubscribe rig.  node scripts/test-mail-trackers.ts
//
// Two pure modules read what a sender wrote and decide what the reader does
// about it:
//
//   1. mail/src/trackers.ts: WHICH IMAGES ONLY REPORT THE OPEN, and whose they
//      are. Tiny and hidden images, known tracking hosts (named), and pixel
//      path shapes (unnamed). An ordinary newsletter picture is not one, even
//      from a company that also tracks.
//   2. mail/src/unsubscribe.ts: LIST-UNSUBSCRIBE (RFC 2369) and
//      LIST-UNSUBSCRIBE-POST (RFC 8058). One-click only for https with the
//      exact Post value; http never; a mailto: with one plain address, keeping
//      only subject and body; hostile values (names before @, ports, numeric
//      hosts, control characters, header injection) refused.
//
// The headers come from real sources built by buildMessage and read back by
// parseMessage, so the rows run on what the reader would see.

import assert from 'node:assert';
import { parseMessage } from '../mail/src/mime.ts';
import { classifyImage, trackerAt, invisible, trackerNames } from '../mail/src/trackers.ts';
import { listUnsubscribe, listUris, webUri, mailUri, ONE_CLICK_BODY } from '../mail/src/unsubscribe.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const eq = (a: unknown, b: unknown, m: string) => {
  let same = true;
  try { assert.deepStrictEqual(a, b); } catch { same = false; }
  ok(same, same ? m : `${m}\n        got  ${JSON.stringify(a)}\n        want ${JSON.stringify(b)}`);
};
const H = (s: string) => console.log(`\n=== ${s} ===`);
const BIG = { width: '600', height: '200' };

// ───────────────────────────────────────────────────────────── trackers

H('known tracking hosts are named, whatever the image size');
{
  const named: Array<[string, string]> = [
    ['https://example.us1.list-manage.com/track/open.php?u=1&id=2', 'Mailchimp'],
    ['https://u123.ct.sendgrid.net/wf/open?upn=abc', 'SendGrid'],
    ['https://t.hubspotemail.net/e2t/to/abc', 'HubSpot'],
    ['https://track.hubspot.com/__ptq.gif?a=1', 'HubSpot'],
    ['https://email.news.example.com/o/eJwtjEEKwzAMBL9TnUOxLMuWfOz', 'Mailgun'],
    ['https://trk.klaviyomail.com/u/abc', 'Klaviyo'],
    ['https://click.exct.net/open.aspx?ffcb10', 'Salesforce'],
    ['https://www.google-analytics.com/collect?v=1&t=event', 'Google Analytics'],
    ['https://ad.doubleclick.net/ddm/ad/x', 'DoubleClick'],
    ['https://api.mixpanel.com/track?data=x', 'Mixpanel'],
    ['https://e.customeriomail.com/e/o/abc', 'Customer.io'],
    ['https://via.intercom.io/o/abc', 'Intercom'],
    ['https://eotrx.substackcdn.com/open?token=x', 'Substack'],
    ['https://r20.rs6.net/on.jsp?a=1', 'Constant Contact'],
    ['https://mailtrack.io/trace/mail/abc.png', 'Mailtrack'],
    ['http://US1.LIST-MANAGE.COM./track/open.php?u=1', 'Mailchimp'],
  ];
  for (const [url, name] of named) {
    const hit = classifyImage(url, BIG);
    eq(hit && { name: hit.name, why: hit.why }, { name, why: 'host' }, `${new URL(url).hostname} is ${name}, even as a 600×200 image`);
  }
  eq(classifyImage('https://us1.list-manage.com/track/open.php', BIG)?.host, 'us1.list-manage.com', 'the host is kept lower case, for the list');
}

H('an ordinary picture is not a tracker, even from a company that tracks');
for (const url of [
  'https://mcusercontent.com/abc/images/photo.jpg',
  'https://gallery.mailchimp.com/abc/images/logo.png',
  'https://us1.list-manage.com/images/banner.png',        // the host, but not its pixel path
  'https://f.hubspotusercontent10.net/hubfs/1/hero.png',
  'https://substack-post-media.s3.amazonaws.com/public/images/a.png',
  'https://img.example/one.png',
  'https://notlist-manage.com/track/photo.png',             // a lookalike is not a suffix
  'https://list-manage.com.evil.example/photo.png',
  'https://image.s7.exct.net/lib/fe8f1570/m/1/hero.png',  // Marketing Cloud's own picture host
  'https://image.exacttarget.com/lib/ff0b/m/2/logo.jpg',
  'https://go.pardot.com/l/123/2026-12-01/abc/hero.png',  // a Pardot newsletter picture
]) eq(classifyImage(url, BIG), null, `${url} at 600×200 loads like any image`);

H('tiny and hidden images are trackers, named when the host is known');
{
  eq(classifyImage('https://track.example/p.gif', { width: '1', height: '1' }), { name: '', host: 'track.example', why: 'pixel' }, '1×1 from an unknown host: an unnamed pixel');
  eq(classifyImage('https://track.example/p.gif', { width: '2px', height: '0' }), { name: '', host: 'track.example', why: 'pixel' }, '2px by 0: a pixel');
  eq(classifyImage('https://track.example/p.gif', { style: 'width: 1px; height: 1px' }), { name: '', host: 'track.example', why: 'pixel' }, 'a pixel by style');
  eq(classifyImage('https://track.example/p.gif', { ...BIG, style: 'display:none' }), { name: '', host: 'track.example', why: 'hidden' }, 'display:none');
  eq(classifyImage('https://track.example/p.gif', { ...BIG, style: 'VISIBILITY: hidden' }), { name: '', host: 'track.example', why: 'hidden' }, 'visibility:hidden, in any case');
  eq(classifyImage('https://t.hubspotemail.net/e2t/to/abc', { width: '1', height: '1' })?.name, 'HubSpot', 'a known host wins over size: the pixel is named');
  eq(classifyImage('https://img.example/a.png', { width: '1', height: '300' }), null, 'a 1px rule line is not a pixel');
  eq(classifyImage('https://img.example/a.png', {}), null, 'an image with no size is not a pixel');
  eq(invisible({ width: 'auto', height: '1' }), null, 'a size that is not a number decides nothing');
}

H('pixel paths from any host are trackers with no name');
{
  for (const url of ['https://news.example/track/open?id=1', 'https://news.example/wf/open?x', 'https://news.example/open.aspx?x', 'https://news.example/img/pixel.gif'])
    eq(classifyImage(url, BIG), { name: '', host: 'news.example', why: 'path' }, `${new URL(url).pathname} is a pixel shape`);
  eq(trackerAt('https://news.example/pixels/gallery.png'), null, 'a path that only contains the word is not');
}

H('what is not a web address is no tracker');
for (const url of ['', 'data:image/png;base64,AAAA', 'cid:abc', 'javascript:alert(1)', 'ftp://list-manage.com/track/', `https://a.example/${'x'.repeat(5000)}`])
  eq(trackerAt(url), null, `${JSON.stringify(url.slice(0, 40))} is not looked at`);
eq(classifyImage(`https://us1.list-manage.com/track/open.php?u=1&pad=${'x'.repeat(5000)}`, BIG)?.name, 'Mailchimp',
  'a known tracker padded past 4,096 characters is still named by its host, never loaded');
eq(classifyImage(`https://t.hubspotemail.net/e2t/${'x'.repeat(20000)}`, BIG)?.host, 't.hubspotemail.net', 'and so is one padded in its path');

H('names for the line: distinct, in order, unnamed counted');
eq(trackerNames([
  { name: 'Mailchimp', host: 'a', why: 'host' }, { name: '', host: 'b', why: 'pixel' },
  { name: 'HubSpot', host: 'c', why: 'host' }, { name: 'Mailchimp', host: 'd', why: 'host' },
]), { names: ['Mailchimp', 'HubSpot'], unnamed: 1 }, 'Mailchimp, HubSpot and one unnamed');

// ───────────────────────────────────────────────────────────── unsubscribe

const headersOf = (lines: string[]) => parseMessage([
  'From: News <news@shop.example>', 'To: you@example.com', 'Subject: Sale', 'Date: Mon, 30 Nov 2026 10:00:00 +0000',
  ...lines, 'MIME-Version: 1.0', 'Content-Type: text/plain', '', 'Hi.', '',
].join('\r\n')).headers;

H('RFC 8058 one-click: https and the exact Post value');
{
  const u = listUnsubscribe(headersOf([
    'List-Unsubscribe: <mailto:leave@lists.shop.example?subject=unsubscribe>,',
    ' <https://lists.shop.example/u/abc?t=1>',
    `List-Unsubscribe-Post: ${ONE_CLICK_BODY}`,
  ]));
  eq(u?.best, 'oneClick', 'a folded header with https and the Post header is one-click');
  eq(u?.web, { url: 'https://lists.shop.example/u/abc?t=1', host: 'lists.shop.example', secure: true, oneClick: true }, 'the address and its host');
  eq(u?.mail, { to: 'leave@lists.shop.example', subject: 'unsubscribe', body: '' }, 'the mailto: is kept as the alternative');
  for (const post of ['List-Unsubscribe=One-Click-Maybe', 'list-unsubscribe=one-click', 'List-Unsubscribe=One-Click; x=1', ''])
    eq(listUnsubscribe(headersOf(['List-Unsubscribe: <https://lists.shop.example/u>', `List-Unsubscribe-Post: ${post}`]))?.best, 'web', `Post "${post}" is not one-click: the page is opened instead`);
  eq(listUnsubscribe(headersOf(['List-Unsubscribe: <http://lists.shop.example/u>', `List-Unsubscribe-Post: ${ONE_CLICK_BODY}`]))?.web,
    { url: 'http://lists.shop.example/u', host: 'lists.shop.example', secure: false, oneClick: false }, 'http is never one-click, whatever Post says');
  eq(listUnsubscribe(headersOf(['List-Unsubscribe: <http://a.shop.example/u>, <https://b.shop.example/u>', `List-Unsubscribe-Post: ${ONE_CLICK_BODY}`]))?.web?.host,
    'b.shop.example', 'with http listed first, the https one is used');
}

H('mailto: drafts, and which is offered first');
{
  const u = listUnsubscribe(headersOf(['List-Unsubscribe: <mailto:leave@lists.shop.example?subject=Remove%20me&body=Please%20remove%20me.&cc=boss@corp.example&bcc=x@y.example>']));
  eq(u, { web: null, mail: { to: 'leave@lists.shop.example', subject: 'Remove me', body: 'Please remove me.' }, best: 'mail' }, 'subject and body kept; cc and bcc dropped');
  eq(listUnsubscribe(headersOf(['List-Unsubscribe: <https://lists.shop.example/u>, <mailto:leave@lists.shop.example>']))?.best, 'mail', 'without one-click, email is offered before a page');
  eq(listUnsubscribe(headersOf(['List-Unsubscribe: (a comment) <https://lists.shop.example/u> junk']))?.best, 'web', 'comments and junk around the brackets are ignored');
  eq(mailUri('mailto:leave@x.example?subject=a%0D%0ABcc:%20victim@x.example'), { to: 'leave@x.example', subject: 'a Bcc: victim@x.example', body: '' }, 'a line break in the subject cannot add a header');
  eq(mailUri('mailto:leave@x.example?subject=a+b')?.subject, 'a b', '+ is a space');
}

H('hostile values are refused');
{
  for (const bad of [
    'https://user:pw@lists.shop.example/u', 'https://lists.shop.example@evil.example/u', 'https://lists.shop.example:8443/u',
    'https://192.168.0.1/u', 'https://[::1]/u', 'https://localhost/u', 'javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd',
    'https://a.localhost/u', 'https://printer.local/u', 'https://admin.svc.internal/u', 'https://router.home.arpa/u', 'https://nas.lan/u',
    'https://lists.shop.example/u\\x', 'https://xn--e1awd7f..example/u', '//lists.shop.example/u', 'ftp://lists.shop.example/u',
  ]) eq(webUri(bad), null, `refused as a page: ${bad}`);
  for (const bad of [
    'mailto:', 'mailto:a@b.example,c@d.example', 'mailto:Name%20<a@b.example>', 'mailto:a@b.example%0D%0ABcc:c@d.example', 'mailto:a@localhost',
    'mailto:a@b.example?subject=%E0%A4%A', 'mailto:@b.example',
  ]) eq(mailUri(bad), null, `refused as an address: ${bad}`);
  eq(listUnsubscribe(headersOf(['List-Unsubscribe: <javascript:alert(1)>, <data:text/html,x>'])), null, 'nothing usable: no Unsubscribe at all');
  eq(listUnsubscribe(headersOf([])), null, 'no header: not list mail');
  eq(listUris(`${'<https://a.example/>'.repeat(50)}`).length, 10, 'at most ten URIs are read');
  eq(listUris(`<https://a.example/${'x'.repeat(3000)}>`).length, 0, 'an over-long URI is skipped');
  const t0 = performance.now();
  listUris('<'.repeat(200_000));
  eq(performance.now() - t0 < 200, true, 'a header of 200,000 "<" is read in linear time');
  eq(listUnsubscribe(headersOf(['List-Unsubscribe: <https://first.shop.example/u>', 'List-Unsubscribe: <https://second.shop.example/u>']))?.web?.host,
    'first.shop.example', 'only the first List-Unsubscribe header counts');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
