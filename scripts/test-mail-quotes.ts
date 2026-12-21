#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail trimmed content rig.  node scripts/test-mail-quotes.ts
//
// mail/src/quotes.ts decides which end of a plain-text message the reader
// folds behind "•••": the quoted history and the signature. Folding something
// a person needed is the failure that matters, so most rows here are messages
// that must NOT be trimmed (inline answers, forwards, prose that looks like an
// attribution, a quote that is the whole message, two-line signatures), beside
// the shapes the common clients write in nine languages. The samples are
// synthesized in the shape those clients produce.
//
// Also: whether a quote repeats the conversation (five-word runs), what folds
// by default, which HTML elements are quote blocks, and that a hostile body
// cannot make the detector slow.

import {
  bodyLines, findTrim, repeats, runsOf, foldByDefault, isForward, quoteMarker, isAttribution, attributionAt,
  MIN_HIDDEN, LONG_QUOTE, type Trim,
} from '../mail/src/quotes.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const H = (s: string) => console.log(`\n=== ${s} ===`);

const trimOf = (text: string, forward = false): Trim | null => findTrim(bodyLines(text), { forward });
/** The text left showing, trimmed of trailing blank lines. */
const shown = (text: string, forward = false): string => {
  const lines = bodyLines(text);
  const t = findTrim(lines, { forward });
  return (t ? lines.slice(0, t.start) : lines).join('\n').replace(/\s+$/, '');
};
const quoteLines = (n: number, prefix = '> ') => Array.from({ length: n }, (_, i) => `${prefix}Quoted line ${i + 1} of the earlier message, with some words.`).join('\n');
const REPLY = 'Thanks, that works for me.\nSee you on Thursday.';

// ───────────────────────────────────────────────────────── attributions

H('a reply under an attribution, in nine languages, folds to the new text');
const ATTRIBUTIONS: Array<[string, string]> = [
  ['en (Gmail)', 'On Mon, Nov 30, 2026 at 10:00 AM Ana Lima <ana@example.org> wrote:'],
  ['en (Apple Mail)', 'On 30 Nov 2026, at 10:00, Ana Lima <ana@example.org> wrote:'],
  ['en (Thunderbird)', 'On 30/11/2026 10:00, Ana Lima wrote:'],
  ['de', 'Am Mo., 30. Nov. 2026 um 10:00 Uhr schrieb Ana Lima <ana@example.org>:'],
  ['de (Apple Mail)', 'Am 30.11.2026 um 10:00 schrieb Ana Lima <ana@example.org>:'],
  ['fr', 'Le lun. 30 nov. 2026 à 10:00, Ana Lima <ana@example.org> a écrit :'],
  ['es', 'El lun, 30 nov 2026 a las 10:00, Ana Lima (<ana@example.org>) escribió:'],
  ['it', 'Il giorno lun 30 nov 2026 alle ore 10:00 Ana Lima <ana@example.org> ha scritto:'],
  ['pt', 'Em seg., 30 de nov. de 2026 às 10:00, Ana Lima <ana@example.org> escreveu:'],
  ['nl', 'Op ma 30 nov 2026 om 10:00 schreef Ana Lima <ana@example.org>:'],
  ['ja (Gmail)', '2026年11月30日(月) 10:00 Ana Lima <ana@example.org>:'],
  ['ja (Apple Mail)', '2026/11/30 10:00、Ana Lima <ana@example.org>のメール:'],
  ['zh (Gmail)', 'Ana Lima <ana@example.org> 于2026年11月30日周一 10:00写道：'],
  ['zh-TW', 'Ana Lima <ana@example.org> 於 2026年11月30日 週一 上午10:00寫道：'],
];
for (const [lang, attr] of ATTRIBUTIONS) {
  const text = `${REPLY}\n\n${attr}\n${quoteLines(6)}\n`;
  const t = trimOf(text);
  ok(!!t && t.kind === 'quote' && shown(text) === REPLY && t.hidden === 7, `${lang}: "${attr.slice(0, 40)}…" starts the fold (${JSON.stringify(t)})`);
}

H('an attribution wrapped over two lines (Gmail wraps at 80)');
{
  const text = `${REPLY}\n\nOn Mon, Nov 30, 2026 at 10:00 AM Ana Maria de Souza Lima <\nana.maria.lima@example.org> wrote:\n\n${quoteLines(4)}\n`;
  ok(shown(text) === REPLY, 'the two lines fold with the quote');
  ok(attributionAt(bodyLines(text), 3) === 2, 'attributionAt reports two lines');
}

H('a bare quote, with no attribution');
{
  const text = `${REPLY}\n\n${quoteLines(5)}`;
  ok(shown(text) === REPLY, 'a trailing ">" run folds');
  const nested = `${REPLY}\n\n> On Sun, Ana wrote:\n>> ${'Deep line one.'}\n>> Deep line two.\n> Middle line.\n`;
  ok(shown(nested) === REPLY, 'nested ">>" quoting folds as one');
}

H('Outlook and other clients that do not quote with ">"');
{
  const orig = `${REPLY}\n\n-----Original Message-----\nFrom: Ana Lima [mailto:ana@example.org]\nSent: Monday, November 30, 2026 10:00 AM\nTo: You\nSubject: Thursday\n\nCan you make Thursday at ten?\n`;
  ok(shown(orig) === REPLY && trimOf(orig)?.hidden === 6, '"-----Original Message-----" and the history under it fold');
  const de = `Danke!\n\n-----Ursprüngliche Nachricht-----\nVon: Ana Lima\nGesendet: Montag, 30. November 2026 10:00\nAn: Sie\nBetreff: Donnerstag\n\nPasst Donnerstag?\n`;
  ok(shown(de) === 'Danke!', 'the German separator too');
  const header = `${REPLY}\n\n________________________________\nFrom: Ana Lima <ana@example.org>\nSent: Monday, November 30, 2026 10:00\nTo: You <you@example.com>\nSubject: Thursday\n\nCan you make Thursday at ten?\nAna\n`;
  ok(shown(header) === REPLY, 'an Outlook header block (From, Sent, To, Subject) folds with the rule above it');
  const fr = `Merci.\n\nDe : Ana Lima <ana@example.org>\nEnvoyé : lundi 30 novembre 2026 10:00\nÀ : Vous\nObjet : Jeudi\n\nJeudi à dix heures ?\n`;
  ok(shown(fr) === 'Merci.', 'the French header block');
  const bold = `${REPLY}\n\n*From:* Ana Lima <ana@example.org>\n*Sent:* Monday, November 30, 2026 10:00\n*To:* You\n*Subject:* Thursday\n\nCan you make Thursday?\n`;
  ok(shown(bold) === REPLY, 'a header block with *bold* field names (Outlook converted to text)');
  const bare = `${REPLY}\n\nOn Mon, Nov 30, 2026 at 10:00 AM Ana <ana@example.org> wrote:\nCan you make Thursday at ten?\nAnd bring the slides.\nAna\n`;
  ok(shown(bare) === REPLY, 'an attribution followed by history that is not quoted at all');
}

// ───────────────────────────────────────────────────────── signatures

H('signatures and phone footers');
{
  const sig = `${REPLY}\n\n-- \nAna Lima\nHead of Things, Example Org\n+1 555 0100\n`;
  const t = trimOf(sig);
  ok(t?.kind === 'signature' && shown(sig) === REPLY && t.hidden === 4, `a "-- " signature folds (${JSON.stringify(t)})`);
  ok(shown(`${REPLY}\n--\nAna Lima\nExample Org\n`) === REPLY, 'a bare "--" delimiter too');
  ok(trimOf(`${REPLY}\n-- \nAna\n`) === null, `a signature of fewer than ${MIN_HIDDEN} lines is not worth a control`);
  const long = `${REPLY}\n-- \n${Array.from({ length: 20 }, (_, i) => `Line ${i}`).join('\n')}\n`;
  ok(trimOf(long) === null, 'twenty lines after "-- " are not a signature');
  for (const footer of ['Sent from my iPhone', 'Von meinem iPhone gesendet', 'Envoyé de mon iPhone', 'Enviado desde mi iPhone', 'Inviato da iPhone',
    'Enviado do meu iPhone', 'Verzonden vanaf mijn iPhone', 'iPhoneから送信', '发自我的iPhone', 'Get Outlook for iOS']) {
    const text = `${REPLY}\n\n${footer}\n\nOn Mon, Nov 30, 2026 at 10:00 AM Ana <ana@example.org> wrote:\n${quoteLines(3)}\n`;
    ok(shown(text) === REPLY, `"${footer}" folds with the quote below it`);
  }
  ok(trimOf(`${REPLY}\n\nSent from my iPhone\n`) === null, 'a phone footer alone is one line: shown');
  const sigAbove = `${REPLY}\n\n-- \nAna Lima\nExample Org\n\nOn Mon, Nov 30, 2026 at 10:00 AM Bob <bob@example.org> wrote:\n${quoteLines(3)}\n`;
  ok(shown(sigAbove) === REPLY, 'a signature just above the quote folds with it');
}

// ───────────────────────────────────────────────── what must NOT be trimmed

H('conservative: what stays');
{
  const inline = `Answers below.\n\n> Can you make Thursday?\nYes, at ten.\n\n> And bring the slides?\nThey are attached.\n${quoteLines(4)}\nThat is all.\n`;
  ok(trimOf(inline) === null, 'inline answers between quotes: nothing folds (the last line is the sender\'s)');
  const bottom = `On Mon, Nov 30, 2026 at 10:00 AM Ana <ana@example.org> wrote:\n${quoteLines(6)}\n\nMy answer is below the quote, as some people write.\n`;
  ok(trimOf(bottom) === null, 'a bottom-posted answer under a quote: nothing folds');
  const onlyQuote = `${quoteLines(10)}\n`;
  ok(trimOf(onlyQuote) === null, 'a message that is only a quote: never the only content');
  const onlyAttr = `On Mon, Nov 30, 2026 at 10:00 AM Ana <ana@example.org> wrote:\n${quoteLines(10)}\n`;
  ok(trimOf(onlyAttr) === null, 'an attribution and a quote, nothing else: shown');
  ok(trimOf(`${REPLY}\n\n> One quoted line.\n> Two.\n`) === null, `a quote of fewer than ${MIN_HIDDEN} lines with its attribution missing stays`);
  const prose = `I spoke to Ana.\nOn Monday she wrote:\nthe plan is fine, and we go ahead on Thursday.\nAfter that we meet again.\n`;
  ok(trimOf(prose) === null, 'prose with "On Monday she wrote:" followed by more prose of the sender: the attribution needs a date, the rest of the body stays');
  const fwd = `FYI, see below.\n\n---------- Forwarded message ---------\nFrom: Ana Lima <ana@example.org>\nDate: Mon, Nov 30, 2026 at 10:00 AM\nSubject: Thursday\nTo: You <you@example.com>\n\nThe agenda for Thursday is attached.\n`;
  ok(trimOf(fwd) === null, 'a Gmail forward: the forwarded message is the content');
  ok(trimOf(`${fwd}\n-- \nAna\nExample Org\n+1 555 0100\n`) === null, 'and its signature, which is the forwarded sender\'s, stays too');
  const fwdOutlook = `FYI.\n\nFrom: Ana Lima <ana@example.org>\nSent: Monday, November 30, 2026 10:00\nTo: You\nSubject: Thursday\n\nThe agenda is attached.\nIt has five items.\n`;
  ok(trimOf(fwdOutlook, true) === null, 'an Outlook forward (subject FW:): its header block stays when the subject says forward');
  ok(trimOf(`FYI.\n\n-- \nAna\nExample Org\n+1 555 0100\n`, true)?.kind === 'signature', 'but a forward\'s own signature still folds');
  const dashes = `Totals:\n--\nApples 3\nPears 4\nPlums 5\n--\nAll fine?\n`;
  ok(shown(dashes) === dashes.trimEnd(), 'a "--" used as a rule mid-message, with the sender\'s question last: shown whole');
  const fromLine = `From: the team\nTo: everyone\nSubject: nothing\nHello all.\n`;
  ok(trimOf(fromLine) === null, 'a body starting with From:/To: lines and no Sent/Date: not a header block, and nothing before it');
  ok(trimOf('') === null && trimOf('\n\n\n') === null, 'an empty body');
}

H('the subject says forward');
{
  for (const s of ['Fwd: Thursday', 'FW: Thursday', 'WG: Donnerstag', 'TR: Jeudi', 'RV: Jueves', 'I: Giovedì', 'Re: Fwd: Thursday', 'ENC: Quinta', '転送: 木曜日']) ok(isForward(s), `"${s}" is a forward`);
  for (const s of ['Re: Thursday', 'Fwding plans', 'Info: build', 'Thursday']) ok(!isForward(s), `"${s}" is not`);
}

// ───────────────────────────────────────────────── repeats and defaults

H('does the quote repeat the conversation?');
{
  const first = 'Can you make Thursday at ten? We need to go over the budget and the slides for the board.\nAna';
  const reply = `Yes, Thursday at ten is fine.\n\nOn Mon, Nov 30, 2026 at 10:00 AM Ana <ana@example.org> wrote:\n> Can you make Thursday at ten? We need to go\n> over the budget and the slides for the board.\n> Ana\n`;
  const lines = bodyLines(reply);
  const t = trimOf(reply)!;
  const hidden = lines.slice(t.start, t.end).join('\n');
  ok(repeats(hidden, [first]), 'a quote re-wrapped at a different width still matches the earlier message');
  ok(!repeats(hidden, ['Something else entirely, about lunch on Friday and the weather.']), 'and does not match an unrelated one');
  ok(!repeats(hidden, []), 'nothing earlier: no repeat');
  ok(foldByDefault(t, true), 'a short quote that repeats the conversation folds');
  ok(!foldByDefault(t, false), `a short quote of something not here stays open (context the reader has nowhere else)`);
  const long = trimOf(`${REPLY}\n\n${quoteLines(LONG_QUOTE)}`)!;
  ok(foldByDefault(long, false), `a quote of ${LONG_QUOTE} lines folds even when it repeats nothing`);
  ok(foldByDefault(trimOf(`${REPLY}\n-- \nAna\nOrg\nPhone\n`)!, false), 'a signature folds');
}

H('40 quoted lines: only the new text shows');
{
  const text = `Sounds good, let's do it.\n\nOn Mon, Nov 30, 2026 at 10:00 AM Ana <ana@example.org> wrote:\n${quoteLines(40)}\n`;
  const t = trimOf(text)!;
  ok(t.hidden === 41 && shown(text) === "Sounds good, let's do it." && foldByDefault(t, false), `41 lines folded, one shown (${JSON.stringify(t)})`);
}

// ───────────────────────────────────────────────────────────── HTML

H('HTML: which elements are quote blocks');
{
  ok(quoteMarker('div', '', 'gmail_quote', '') === 'block', 'Gmail: div.gmail_quote');
  ok(quoteMarker('div', '', 'gmail_quote gmail_quote_container', '') === 'block', 'Gmail\'s newer container');
  ok(quoteMarker('blockquote', '', '', 'cite') === 'block', 'Apple Mail and Thunderbird: blockquote[type=cite]');
  ok(quoteMarker('div', '', 'moz-cite-prefix', '') === 'block', 'Thunderbird\'s attribution line');
  ok(quoteMarker('div', '', 'yahoo_quoted', '') === 'block', 'Yahoo');
  ok(quoteMarker('div', 'divRplyFwdMsg', '', '') === 'rest' && quoteMarker('div', 'x_divRplyFwdMsg', '', '') === 'rest', 'Outlook: #divRplyFwdMsg folds itself and what follows');
  ok(quoteMarker('div', 'appendonsend', '', '') === 'rest', 'Outlook: #appendonsend');
  ok(quoteMarker('blockquote', '', '', '') === '' && quoteMarker('div', '', 'gmail_quoted_reply_x', '') === '' && quoteMarker('div', 'quote', 'quote', '') === '',
    'a plain blockquote, a look-alike class or id: not quotes');
  ok(isAttribution('On Mon, Nov 30, 2026 at 10:00 AM Ana <ana@example.org> wrote:') && isAttribution('  Am 30.11.2026 um 10:00\n schrieb Ana:  '), 'attribution text, whitespace collapsed');
  ok(!isAttribution('Hello') && !isAttribution(`On ${'x'.repeat(400)} wrote:`), 'not a greeting, not a paragraph');
}

// ───────────────────────────────────────────────────────────── hostile

H('a hostile body cannot make it slow');
{
  const t0 = performance.now();
  const alt = Array.from({ length: 20_000 }, (_, i) => (i % 2 ? '> quoted' : 'mine')).join('\n');
  findTrim(bodyLines(alt));
  const attrs = Array.from({ length: 3_000 }, () => 'On Mon, Nov 30, 2026 at 10:00 AM Ana <ana@example.org> wrote:\nmine').join('\n');
  findTrim(bodyLines(attrs));
  const dash = Array.from({ length: 20_000 }, () => '--').join('\n');
  findTrim(bodyLines(dash));
  const longLine = `On ${'a '.repeat(150_000)}`;
  findTrim(bodyLines(longLine));
  const ms = performance.now() - t0;
  ok(ms < 1500, `20,000 alternating lines, 3,000 attributions, 20,000 delimiters and a 300 KB line: ${ms.toFixed(0)} ms`);
}

{
  // Every attribution followed by a mix of quoted and unquoted lines makes the
  // "is the rest all quoted?" question about the whole remaining body: asked
  // naively for each one, a 300 KB message (the reader's cap) took 9 seconds.
  let mixed = 'hi\n';
  while (mixed.length < 300_000) mixed += 'On 1 a wrote:\n> x\n';
  mixed += 'mine\n';
  const t0 = performance.now();
  const t = findTrim(bodyLines(mixed));
  const ms = performance.now() - t0;
  ok(t === null && ms < 1000, `300 KB of attributions, each followed by a quote, then the sender's own line: nothing folds, in ${ms.toFixed(0)} ms`);
  let bare = 'hi\n';
  while (bare.length < 300_000) bare += 'On 1 a wrote:\nfoo\n> x\n';
  const t1 = performance.now();
  findTrim(bodyLines(bare));
  const ms1 = performance.now() - t1;
  ok(ms1 < 1000, `300 KB of attributions, bare and quoted lines after each: ${ms1.toFixed(0)} ms`);
}
{
  // A long unread conversation: every later message with a short quote asks
  // whether it repeats ALL the earlier ones. Read once each (runsOf), sixty
  // messages of 12 KB take milliseconds; read again for every message, seconds.
  const body = (k: number) => Array.from({ length: 200 }, (_, i) => `message ${k} line ${i} with some words about the plan and budget`).join('\n');
  const msgs = Array.from({ length: 60 }, (_, k) => body(k));
  const t0 = performance.now();
  const sets = msgs.map(runsOf);
  let any = false;
  for (let k = 1; k < 60; k++) any = repeats('> message 3 line 7 with some words\n> about the plan and budget\n> thanks', sets.slice(0, k)) || any;
  const ms = performance.now() - t0;
  ok(any && repeats('> message 3 line 7 with some words\n> about the plan and budget', [sets[3]]) && !repeats('> nothing anyone wrote before here', sets),
    'runsOf: the same answers as the bodies themselves');
  ok(ms < 1000, `sixty 12 KB messages, each asked about every earlier one: ${ms.toFixed(0)} ms`);
  ok(repeats('> message 3 line 7 with some words\n> about the plan and budget', [msgs[3]]) === repeats('> message 3 line 7 with some words\n> about the plan and budget', [sets[3]]),
    'repeats() takes a body or its runs alike');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
