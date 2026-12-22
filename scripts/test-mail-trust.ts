#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail sender trust rig.  node scripts/test-mail-trust.ts
//
// mail/src/trust.ts decides when the reader says "Be careful with this
// message", from the message alone. Every header it reads was written by a
// stranger, so the rows check both directions:
//
//   1. WHICH Authentication-Results header is believed: the topmost one from
//      the viewer's own server, or by position only above hops inside that
//      server's organisation. A sender's own header written lower down, below
//      a hop from elsewhere, is never read, whatever it claims.
//   2. The strong findings: DMARC fail, a display name naming another
//      address, domain or brand, an xn-- or mixed-alphabet homograph, a
//      domain that looks like a correspondent's, a link whose text is another
//      site's address.
//   3. The controls: ordinary mail, a newsletter routed through a click
//      counter, a real brand from its real domain, an honest IDN, a message
//      with NO results at all: no banner for any of them.
//
// Messages are parsed by parseMessage from real sources, so the rows read the
// headers the app would.

import assert from 'node:assert';
import { parseMessage } from '../mail/src/mime.ts';
import { assessTrust, believedAuth, parseAuthResults, orgDomain, skeleton, type TrustReport } from '../mail/src/trust.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const eq = (a: unknown, b: unknown, m: string) => {
  let same = true;
  try { assert.deepStrictEqual(a, b); } catch { same = false; }
  ok(same, same ? m : `${m}\n        got  ${JSON.stringify(a)}\n        want ${JSON.stringify(b)}`);
};
const H = (s: string) => console.log(`\n=== ${s} ===`);

interface Spec { head?: string[]; from: string; replyTo?: string; links?: Array<{ href: string; text: string }>; firstTime?: boolean; known?: string[]; receivers?: string[] }
function judge(s: Spec): TrustReport {
  const raw = [...(s.head ?? []), `From: ${s.from}`, ...(s.replyTo ? [`Reply-To: ${s.replyTo}`] : []), 'To: you@example.com', 'Subject: Hello',
    'Date: Mon, 30 Nov 2026 10:00:00 +0000', 'Message-ID: <x@example>', '', 'Body.', ''].join('\r\n');
  const p = parseMessage(raw);
  return assessTrust({
    headers: p.headers, from: p.from[0] ?? null, replyTo: p.replyTo, links: s.links ?? [],
    firstTime: s.firstTime ?? false, known: s.known ?? ['example.com', 'microsoft.com', 'ana-studio.org'], receivers: s.receivers,
  });
}
const kinds = (r: TrustReport, strongOnly = true) => r.findings.filter((f) => !strongOnly || f.strong).map((f) => f.kind);

// ─────────────────────────────────────────────────────── the helpers

H('domains and skeletons');
eq([orgDomain('mx.google.com'), orgDomain('a.b.example.co.uk'), orgDomain('example.org'), orgDomain('MAIL.Example.COM.')],
  ['google.com', 'example.co.uk', 'example.org', 'example.com'], 'the organisation of a host, co.uk-style levels kept');
ok(skeleton('rnicrosoft.com') === skeleton('microsoft.com'), 'rn reads as m: rnicrosoft looks like microsoft');
ok(skeleton('paypa1.com') === skeleton('paypal.com'), '1 reads as l: paypa1 looks like paypal');
ok(skeleton('pаypal.com') === skeleton('paypal.com'), 'a Cyrillic а reads as a');
ok(skeleton('example.org') !== skeleton('exemple.org'), 'a different letter is a different name');

H('parsing Authentication-Results');
{
  const a = parseAuthResults('mx.google.com; dkim=pass header.i=@paypal.com header.s=pp header.b=abc; spf=pass (google.com: domain of x designates 1.2.3.4 as permitted sender) smtp.mailfrom=bounce@paypal.com; dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=paypal.com');
  eq(a.by, 'mx.google.com', 'the authserv-id is read');
  eq(a.methods.map((m) => `${m.method}=${m.result}`), ['dkim=pass', 'spf=pass', 'dmarc=pass'], 'every method and result, comments ignored');
  const ms = parseAuthResults('spf=pass (sender IP is 1.2.3.4) smtp.mailfrom=example.com; dkim=pass (signature was verified) header.d=example.com;dmarc=pass action=none header.from=example.com;compauth=pass reason=100');
  eq([ms.by, ms.methods.length], ['', 4], 'a header with no authserv-id (Microsoft\'s) starts with a method');
  const junk = parseAuthResults('((((; ;=;; dkim=; x');
  ok(Array.isArray(junk.methods), 'nonsense parses to nothing, without throwing');
}

// ─────────────────────────────────────────── which header is believed

const GMAIL_TOP = [
  'Delivered-To: you@gmail.com',
  'Received: by 2002:a05:7300:1234:b0:12a:3456:7890 with SMTP id x; Mon, 30 Nov 2026 02:00:00 -0800 (PST)',
  'ARC-Authentication-Results: i=1; mx.google.com; dmarc=fail header.from=example.com',
];

H('a forged result written lower down is not read');
{
  // the receiver added none; the sender's own header claims everything passed
  const r = judge({ from: 'PayPal <service@paypal.com>', head: [
    'Received: from evil.example (evil.example [203.0.113.9]) by mx.receiver.example; Mon, 30 Nov 2026 10:00:00 +0000',
    'Authentication-Results: mx.evil.example; spf=pass smtp.mailfrom=paypal.com; dkim=pass header.d=paypal.com; dmarc=pass header.from=paypal.com',
  ] });
  eq(r.auth, null, 'below a hop from another organisation, a pass is not believed');
  const h = parseMessage(['Received: from a by mx.receiver.example', 'Authentication-Results: mx.receiver.example; dmarc=pass header.from=x.example',
    'Authentication-Results: mx.receiver.example; dmarc=fail header.from=x.example', 'From: a@x.example', '', 'b'].join('\r\n')).headers;
  eq(believedAuth(h)?.parsed.methods[0].result, 'pass', 'by position: the topmost header, never a lower one');
  const forgedBelow = parseMessage([
    'Authentication-Results: mx.receiver.example; dmarc=fail header.from=bank.example',
    'Received: from evil.example by mx.receiver.example',
    'Authentication-Results: mx.receiver.example; dmarc=pass header.from=bank.example',
    'From: a@bank.example', '', 'b'].join('\r\n')).headers;
  eq(believedAuth(forgedBelow, ['receiver.example'])?.parsed.methods[0].result, 'fail', 'with an account: the topmost header from the viewer\'s own server');
  const other = parseMessage([
    'Authentication-Results: mx.someone-else.example; dmarc=pass header.from=bank.example',
    'Received: from relay by mx.someone-else.example',
    'Authentication-Results: mx.receiver.example; dmarc=fail header.from=bank.example',
    'From: a@bank.example', '', 'b'].join('\r\n')).headers;
  // Anyone can write the viewer's own domain as an authserv-id, so a lower
  // header is no better for naming it. (This row used to ask for the lower one.)
  eq([believedAuth(other, ['receiver.example'])?.basis, believedAuth(other, ['receiver.example'])?.parsed.by], ['position', 'mx.someone-else.example'],
    'a lower header naming the viewer\'s own server never replaces the topmost');
  const r2 = judge({ from: 'Bank <alerts@bank.example>', head: [
    'Received: from relay.example by mx.receiver.example',
    'Authentication-Results: mx.receiver.example; dmarc=fail header.from=bank.example',
    'Received: from evil.example by relay.example',
    'Authentication-Results: relay.example; dmarc=pass header.from=bank.example',
  ] });
  eq([r2.auth?.dmarc?.result, r2.auth?.by], ['fail', 'mx.receiver.example'], 'the receiver\'s own header above its own hop is the one read');
}

H('Gmail\'s layout: an internal hop above the results');
{
  const r = judge({ from: 'Shop <news@shop.example>', head: [...GMAIL_TOP,
    'Received: from mail.shop.example (mail.shop.example. [198.51.100.7]) by mx.google.com with ESMTPS id y',
    'Authentication-Results: mx.google.com; dkim=pass header.i=@shop.example; spf=pass smtp.mailfrom=bounce@shop.example; dmarc=pass header.from=shop.example',
  ] });
  ok(r.auth !== null, 'an IP-only "by" above it is internal: the header is read');
  ok(r.auth?.basis === 'position' && r.auth?.by === 'mx.google.com', 'and it is said as reported by mx.google.com');
  eq([r.auth?.spf?.result, r.auth?.dkim[0]?.result, r.auth?.dmarc?.result, r.auth?.aligned], ['pass', 'pass', 'pass', true], 'spf, dkim and dmarc pass; d= is the From domain');
  ok(!r.strong, 'all pass: no banner');
}

H('DMARC fail');
{
  const r = judge({ from: 'Ana <ana@example.com>', head: [
    'Authentication-Results: mx.receiver.example; spf=fail smtp.mailfrom=evil.example; dkim=pass header.d=evil.example; dmarc=fail (p=reject) header.from=example.com',
  ] });
  eq(kinds(r), ['dmarc'], 'DMARC fail as reported is a strong finding');
  eq(r.auth?.aligned, false, 'a passing signature from another domain is not aligned');
  const none = judge({ from: 'Ana <ana@example.com>', head: ['Authentication-Results: mx.receiver.example; spf=none; dkim=none; dmarc=none header.from=example.com'] });
  ok(!none.strong, 'none is not fail: no banner');
}

// ─────────────────────────────────────────────────── the display name

H('a display name that says someone else');
{
  const brand = judge({ from: '"PayPal" <service@paypal-secure-login.example>' });
  eq(kinds(brand), ['name-brand'], 'the name says PayPal, the address is not PayPal\'s');
  eq(brand.findings[0].vars, { brand: 'PayPal', domain: 'paypal-secure-login.example' }, 'with the brand and the real domain to say so');
  eq(kinds(judge({ from: '"PayPaI Security" <x@mail.example>' })), ['name-brand'], 'a capital I for an l is still PayPal');
  eq(kinds(judge({ from: '"Microsoft account team" <no-reply@ms-verify.example>' })), ['name-brand'], 'Microsoft from elsewhere');
  eq(kinds(judge({ from: '"support@apple.com" <help@fruit-help.example>' })), ['name-address'], 'a name that is another address');
  eq(kinds(judge({ from: '"amazon.com orders" <orders@shipping-notice.example>' })), ['name-domain'], 'a name that is another domain');
  ok(!judge({ from: 'PayPal <service@intl.paypal.com>' }).strong, 'control: PayPal from paypal.com');
  ok(!judge({ from: 'Amazon.co.uk <auto-confirm@amazon.co.uk>' }).strong, 'control: Amazon from amazon.co.uk');
  ok(!judge({ from: '"Google Calendar" <calendar-notification@google.com>' }).strong, 'control: Google from google.com');
  ok(!judge({ from: '"ana@example.com" <ana@example.com>' }).strong, 'control: a name that is the same address');
  ok(!judge({ from: '"Ana Lima" <ana@ana-studio.org>' }).strong, 'control: an ordinary name');
  ok(!judge({ from: '"Pineapple Express Deli" <hi@deli.example>' }).strong, 'control: a brand word inside another word is not the brand');
  const generic = judge({ from: '"Security Team" <alerts@random.example>', firstTime: true });
  eq([kinds(generic), kinds(generic, false)], [[], ['name-generic']], 'a generic "Security Team" from someone new is a note, not a banner');
}

// ─────────────────────────────────────────────────── the sender's domain

H('homographs and lookalikes');
{
  const mixed = judge({ from: 'Billing <billing@xn--pypal-4ve.com>' });
  eq(kinds(mixed), ['mixed-script', 'lookalike'], 'xn--pypal-4ve.com: Latin and Cyrillic in one name, and it looks like paypal.com');
  eq(mixed.findings[0].vars.domain, 'pаypal.com', 'the domain is shown decoded, as it would look');
  const whole = judge({ from: 'Apple <id@xn--80ak6aa92e.com>' });
  ok(kinds(whole).includes('lookalike') && whole.findings.find((f) => f.kind === 'lookalike')?.vars.like === 'apple.com', 'an all-Cyrillic аррӏе.com looks like apple.com');
  const rn = judge({ from: 'IT <it@rnicrosoft.com>' });
  eq(kinds(rn), ['lookalike'], 'rnicrosoft.com looks like microsoft.com');
  const corr = judge({ from: 'Ana <ana@ana-studi0.org>' });
  eq([kinds(corr), corr.findings[0]?.vars.like], [['lookalike'], 'ana-studio.org'], 'ana-studi0.org looks like a domain the viewer writes to');
  eq(kinds(judge({ from: 'Billing <pay@paypa1.com>' })), ['lookalike'], 'paypa1.com looks like paypal.com');
  ok(!judge({ from: 'Ana <ana@ana-studio.org>' }).strong, 'control: the correspondent\'s real domain');
  ok(!judge({ from: 'Bob <bob@other-studio.org>' }).strong, 'control: a different domain that does not look alike');
  const idn = judge({ from: 'Café <hola@xn--caf-dma.example>' });
  eq([kinds(idn), kinds(idn, false)], [[], ['idn']], 'control: an honest IDN (café) is a note, not a banner');
}

// ─────────────────────────────────────────────────── replies and links

H('Reply-To elsewhere from someone new');
{
  const r = judge({ from: 'Shop <hi@shop.example>', replyTo: 'claims@free-mail.example', firstTime: true });
  eq([kinds(r), kinds(r, false)], [[], ['replyto']], 'a note, not a banner');
  ok(!kinds(judge({ from: 'Shop <hi@shop.example>', replyTo: 'claims@free-mail.example' }), false).includes('replyto'), 'not for someone already known');
  ok(!kinds(judge({ from: 'Shop <hi@shop.example>', replyTo: 'help@support.shop.example', firstTime: true }), false).includes('replyto'), 'not for the same organisation');
}

H('links whose text is another site');
{
  const r = judge({ from: 'Ana <ana@example.com>', links: [
    { href: 'https://example.com/a', text: 'Read more' },
    { href: 'https://paypal-secure-login.example/signin', text: 'https://www.paypal.com/signin' },
  ] });
  eq(kinds(r), ['link'], 'text https://www.paypal.com that opens paypal-secure-login.example is strong');
  eq(r.links.map((l) => [l.index, l.claimed, l.host, l.strong]), [[1, 'paypal.com', 'paypal-secure-login.example', true]], 'the link is flagged by its number');
  const named = judge({ from: 'Ana <ana@example.com>', links: [{ href: 'https://evil.example/x', text: 'microsoft.com' }] });
  eq(kinds(named), ['link'], 'a bare domain the viewer knows, opening elsewhere, is strong');
  const news = judge({ from: 'Weekly <news@shop.example>', links: [
    { href: 'https://click.mailer.example/u/123', text: 'shop.example' },
    { href: 'https://click.mailer.example/u/124', text: 'View in browser' },
    { href: 'https://www.shop.example/', text: 'www.shop.example' },
    { href: 'https://shop.example/a', text: 'https://blog.shop.example/a' },
  ] });
  eq([kinds(news), news.links.map((l) => [l.index, l.strong])], [[], [[0, false]]], 'control: a newsletter footer through a click counter is flagged quietly, no banner');
}

H('calibration: the sender’s own site, look-alike names, invisible letters');
{
  const own = judge({ from: 'Shop Weekly <news@shop.example>', links: [
    { href: 'https://click.mailer.example/u/7', text: 'https://www.shop.example' },
    { href: 'https://click.mailer.example/u/8', text: 'www.shop.example' },
  ] });
  eq([kinds(own), own.links.map((l) => [l.index, l.strong])], [[], [[0, false], [1, false]]],
    'control: the sender\'s own site written as a web address, through a click counter, is a quiet flag, no banner');
  const brandOwn = judge({ from: '"PayPal" <service@paypal.com>', links: [{ href: 'https://paypal-secure-login.example/', text: 'https://www.paypal.com' }] });
  eq(kinds(brandOwn), ['link'], 'but a listed brand\'s site opening elsewhere stays strong, even from the brand\'s own address');
  const other = judge({ from: 'Shop Weekly <news@shop.example>', links: [{ href: 'https://evil.example/', text: 'https://www.bank.example/login' }] });
  eq(kinds(other), ['link'], 'and another site written as a web address stays strong');
  const wrapped = judge({ from: 'x <x@evil.example>', links: [
    { href: 'https://evil.example/a', text: '<www.paypal.com>' },
    { href: 'https://evil.example/b', text: 'https://www.paypal.com@evil.example/' },
  ] });
  eq(wrapped.links.map((l) => [l.index, l.claimed, l.strong]), [[0, 'paypal.com', true], [1, 'paypal.com', true]],
    'link text in angle brackets, or with a user@ part, is still read as the site it shows');
  eq(kinds(judge({ from: 'Market Outlook <news@bank.example>' })), [], 'control: "Outlook" as an ordinary word is not Microsoft');
  eq(kinds(judge({ from: 'Amazon Web Services <no-reply@verify.signin.aws>' })), [], 'control: AWS from signin.aws, a domain it really sends from');
  eq(kinds(judge({ from: '=?utf-8?Q?Pay=E2=80=8BPal?= <x@evil.example>' })), ['name-brand'], 'a zero-width space inside the name does not hide PayPal');
  eq(kinds(judge({ from: '=?utf-8?B?77yw772B772Z77yw772B772M?= <x@evil.example>' })), ['name-brand'], 'nor do full-width letters');
  eq(kinds(judge({ from: '=?utf-8?Q?service=EF=BC=A0paypal.com?= <x@evil.example>' })), ['name-address'], 'a full-width @ in the name still makes an address');
  eq(believedAuth([
    ['Received', 'from relay (by mx.google.com) by mx.other.example; Mon, 30 Nov 2026'],
    ['Authentication-Results', 'mx.google.com; dmarc=pass header.from=evil.example'],
  ]), null, 'a "by" inside a Received comment is not the hop: the header below a hop from elsewhere is not read');
}

H('forgeries inside and around the real header');
{
  const hidden = judge({ from: 'Bank <alerts@bank.example>', receivers: ['gmail.com'], head: [
    'Received: from evil.example by mx.google.com',
    'Authentication-Results: mx.google.com; dmarc=fail (p=REJECT) header.from=bank.example',
    'Authentication-Results: gmail.com; dmarc=pass header.from=bank.example',
  ] });
  eq([hidden.auth?.by, kinds(hidden)], ['mx.google.com', ['dmarc']], 'a forged header naming the viewer\'s own domain does not hide the real fail above it');
  const quoted = judge({ from: 'Bank <alerts@bank.example>', head: [
    'Authentication-Results: mx.receiver.example; spf=pass smtp.mailfrom="x; dmarc=pass header.from=bank.example; "@evil.example; dmarc=fail header.from=bank.example',
  ] });
  eq([quoted.auth?.dmarc?.result, kinds(quoted)], ['fail', ['dmarc']], 'a result written inside a quoted sender address is not a result');
  eq(judge({ from: 'Bank <alerts@bank.example>', head: [
    'Authentication-Results: mx.receiver.example; spf=pass (domain of x) ; dmarc=pass (@evil.example) smtp.mailfrom=evil.example; dmarc=fail header.from=bank.example',
  ] }).auth?.dmarc?.result, 'fail', 'DMARC reported twice: the failure counts');
  const AR: [string, string] = ['Authentication-Results', 'mx.receiver.example; dmarc=fail header.from=bank.example'];
  eq(believedAuth([['Received', 'from by ([203.0.113.9]) by mx.receiver.example; now'], AR])?.basis, 'position', 'a sender that greets as "by" does not move the hop');
  eq(believedAuth([['Received', 'from ( ([203.0.113.9]) by mx.other.example; now'], AR]), null, 'a hop whose host cannot be read is not taken as internal');
  eq(believedAuth([['Received', 'by 10.0.0.1 with SMTP; now'], AR]), null, 'bare addresses alone do not say whose hop it was');
  const bidi = judge({ from: 'Ana <ana@evil\u202emoc.example>', replyTo: 'x@\u202emoc.example', firstTime: true, head: ['Authentication-Results: mx\u202e.example; dmarc=fail header.from=x.example'] });
  ok(!/[\u200b-\u200f\u202a-\u202e]/.test(JSON.stringify([bidi.findings, bidi.auth])) && bidi.findings.length > 1, 'characters that reorder a line never reach a sentence');
}

H('ordinary mailing lists and newsletters');
{
  const LIST = ['List-Id: Garden list <garden.lists.example>'];
  const via = judge({ from: '"\'ana@studio.example\' via Garden list" <garden@lists.example>', head: LIST });
  eq([kinds(via), kinds(via, false)], [[], ['name-via']], 'an author\'s address "via" the list, from the list\'s domain, is a note');
  eq(kinds(judge({ from: '"service@paypal.com via Garden" <garden@lists.example>', head: LIST })), ['name-address'], 'but not a brand\'s address');
  eq(kinds(judge({ from: '"boss@example.com via Team" <x@lists.example>', head: LIST })), ['name-address'], 'nor a domain the viewer uses');
  eq(kinds(judge({ from: '"ana@studio.example via Garden list" <x@evil.example>', head: LIST })), ['name-address'], 'nor from outside the list\'s domain');
  const fail = (policy: string, list: boolean) => judge({ from: 'Ana <ana@studio.example>', head: [`Authentication-Results: mx.receiver.example; dmarc=fail ${policy} header.from=studio.example`, ...(list ? LIST : [])] });
  eq([kinds(fail('(p=NONE sp=NONE dis=NONE)', true)), kinds(fail('(p=NONE)', true), false)], [[], ['dmarc-list']], 'DMARC fail on a list, where the domain asks for no action, is a note');
  eq(kinds(fail('action=none', true)), [], 'the same as Microsoft writes it');
  eq(kinds(fail('(p=NONE)', false)), ['dmarc'], 'but strong off a list');
  eq(kinds(fail('(p=REJECT)', true)), ['dmarc'], 'and strong where the domain asks for rejection');
  const counter = (texts: string[], head: string[]) => judge({ from: 'Weekly <news@shop.example>', head, links: texts.map((text, i) => ({ href: `https://click.mailer.example/u/${i}`, text })) });
  const UNSUB = ['List-Unsubscribe: <https://click.mailer.example/off>'];
  const foot = ['View in browser', 'https://www.partner.example/post', 'facebook.com/shop', 'Unsubscribe'];
  const c = counter(foot, UNSUB);
  eq([kinds(c), c.links.map((l) => l.strong)], [[], [false, false]], 'another site and a social page through the click counter every link uses: quiet flags');
  eq(kinds(counter(foot, [])), ['link'], 'strong when the message does not say it is bulk');
  eq(kinds(counter(['https://www.partner.example/post'], UNSUB)), ['link'], 'strong when it is the only link there');
  eq(kinds(counter(['a', 'b', 'https://www.paypal.com/signin'], UNSUB)), ['link'], 'strong for PayPal, bulk or not');
  const wrapped = (href: string, text = 'https://www.partner.example/post') => judge({ from: 'Ana <ana@studio.example>', links: [{ href, text }] }).links.map((l) => l.host);
  const T = encodeURIComponent('https://www.partner.example/post');
  eq([wrapped(`https://nam02.safelinks.protection.outlook.com/?url=${T}&data=x`), wrapped(`https://www.google.com/url?q=${T}`),
    wrapped('https://urldefense.com/v3/__https://www.partner.example/post__;!!x'), wrapped('https://urldefense.proofpoint.com/v2/url?u=https-3A__www.partner.example_post&d=x')],
  [[], [], [], []], 'a mail filter\'s wrapped link is judged by the address inside it');
  eq(wrapped(`https://nam02.safelinks.protection.outlook.com/?url=${encodeURIComponent('https://evil.example/')}`), ['evil.example'], 'and one that hides another site is named by that site');
  eq([wrapped('https://files.example/1', 'report.pdf'), wrapped('https://people.example/ana', 'ana.lima@studio.example')], [[], []], 'a file name or an email address as link text is not a site');
  ok(!judge({ from: '"Amazon.com" <x@amazon.co.uk>', links: [{ href: 'https://youtu.be/x', text: 'https://www.youtube.com/watch?v=x' }] }).strong, 'two domains of one brand are not a mismatch');
  ok(!judge({ from: 'PayPal <service@paypal.it>' }).strong, 'PayPal from paypal.it');
  const ndr = '"Microsoft Outlook" <MicrosoftExchange329e71ec88ae4615bbc36ab6ce41109e@';
  eq([kinds(judge({ from: `${ndr}example.com>` })), kinds(judge({ from: `${ndr}evil.example>` }))], [[], ['name-brand']], 'an Exchange bounce from the viewer\'s own domain is not a brand in disguise; from elsewhere it is');
}

H('hostile sizes');
{
  const timed = (f: () => unknown) => { const t0 = performance.now(); f(); return performance.now() - t0; };
  const N = 200_000;
  const big = timed(() => judge({
    from: `"${'a@'.repeat(N)}" <x@xn--${'a'.repeat(N)}-${'b'.repeat(N)}.example>`, receivers: ['receiver.example'], firstTime: true,
    head: [
      ...Array.from({ length: 2000 }, () => `Received: from ${'by '.repeat(400)}`),
      ...Array.from({ length: 300 }, () => `Authentication-Results: x.example; dkim=pass ${'a'.repeat(8000)}`),
      `List-Id: ${'<'.repeat(N)}`,
    ],
    links: Array.from({ length: 500 }, () => ({ href: 'https://evil.example/', text: 'a.'.repeat(150) })),
  }));
  ok(big < 1500, `very long names, domains, headers and links are judged promptly (${Math.round(big)} ms)`);
}

H('no results at all: nothing to warn about');
{
  const r = judge({ from: 'Ana Lima <ana@ana-studio.org>' });
  eq([r.auth, r.findings], [null, []], 'plain local mail: no results, no findings');
  const hostile = judge({ from: '"<img src=x onerror=alert(1)>" <a@b.example>', head: ['Authentication-Results: <b>mx</b>.evil; dmarc=fail header.from=b.example'] });
  eq(hostile.auth?.by, '<b>mx</b>.evil', 'a hostile authserv-id is kept as a plain string (the reader sets it as text)');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
