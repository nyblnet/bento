// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Trimmed content: the quoted history and the signature at the end of a
// message, found so the reader can fold them behind one "•••" control.
//
// Pure: no DOM, so scripts/test-mail-quotes.ts runs it under node. Nothing here
// changes a message: the reader decides what to SHOW, and the stored bytes,
// search and export never see this.
//
// CONSERVATIVE BY RULE. Folding text a person needed is worse than showing
// text they did not, so:
//   - only the END of a message is ever trimmed, in one piece. A quote with an
//     answer below it (bottom posting, inline replies) stays where it is;
//   - never fewer than MIN_HIDDEN non-blank lines;
//   - never the only content: something the sender wrote must stay visible;
//   - a forward (Fwd:, WG:, TR:, ...) keeps what it forwards: only its
//     signature can fold.
//
// Plain text is read here; HTML is marked by the sanitizer (sanitize.ts), which
// asks quoteMarker() about each element and wraps the trailing quote blocks in
// <details>, which needs no script inside the sealed frame.

/** fewer hidden lines than this are not worth a control */
export const MIN_HIDDEN = 3;
/** a quote this long folds even when it repeats nothing in the conversation */
export const LONG_QUOTE = 8;
/** a signature longer than this is probably not one */
const SIG_MAX = 14;

export type TrimKind = 'quote' | 'signature';

export interface Trim {
  /** first hidden line (an index into bodyLines()) */
  start: number;
  /** one past the last hidden line */
  end: number;
  kind: TrimKind;
  /** non-blank lines hidden */
  hidden: number;
}

/** The lines a body is drawn and trimmed by: one split, so indexes agree. */
export function bodyLines(text: string): string[] {
  return text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');
}

const blank = (s: string) => s.trim() === '';
const quoted = (s: string) => /^\s{0,3}>/.test(s);

// ── the lines that start someone else's text ─────────────────────────────

/** "On <date>, <name> wrote:" and its translations, as the common clients
 *  write them. Each carries a date, so a digit is required ("On Monday she
 *  wrote:" is prose). Bounded: a long line is prose, not an attribution. */
const ATTRIBUTION: RegExp[] = [
  /^(?=.*\d)On\b.{4,240}\bwrote\s*:$/i,                                      // en
  /^(?=.*\d)Am\b.{4,240}\bschrieb\b.{0,240}:$/i,                             // de
  /^(?=.*\d)Le\b.{4,240}\ba\s+écrit\s*:$/i,                                  // fr
  /^(?=.*\d)El\b.{4,240}\bescribió\s*:$/i,                                   // es
  /^(?=.*\d)(?:Il|In data)\b.{4,240}\bha\s+scritto\s*:$/i,                   // it
  /^(?=.*\d)(?:Em|No dia)\b.{4,240}\bescreveu\s*:$/i,                        // pt
  /^(?=.*\d)Op\b.{4,240}\b(?:schreef|heeft\b.{0,120}\bgeschreven)\b.{0,120}:$/i, // nl
  /^\d{4}\s*[年/.-]\s*\d{1,2}\s*[月/.-]\s*\d{1,2}.{0,200}(?:<[^<>\s]+@[^<>\s]+>|のメール|さんは書きました)\s*[:：]$/, // ja
  /^.{0,240}(?:于|於)\s*\d{4}.{0,120}(?:写道|寫道)\s*[:：]$/,         // zh
  /^.{0,240}\b\d{4}\b.{0,120}(?:写道|寫道)\s*[:：]$/,                  // zh, date first
];

/** "-----Original Message-----" and its translations. */
const ORIGINAL = /^\s*-{3,}\s*(?:Original Message|Ursprüngliche Nachricht|Originalnachricht|Message d'origine|Mensaje original|Messaggio originale|Mensagem original|Oorspronkelijk bericht|Origineel bericht|原始邮件|原始郵件|元のメッセージ|元メッセージ)\s*-{3,}\s*$/i;

/** A forward's own header line: never a reason to trim. */
const FORWARDED = /^\s*-{2,}\s*(?:Forwarded message|Weitergeleitete Nachricht|Message transféré|Mensaje reenviado|Messaggio inoltrato|Mensagem encaminhada|Doorgestuurd bericht|转发的邮件|転送メッセージ)|^\s*Begin forwarded message\s*:/i;

// Outlook's header block: From, then Sent or Date, then To or Subject.
const H_FROM = /^\s*\*?(?:From|Von|De|Da|Van|Från|Fra|发件人|寄件者|差出人)\s*\*?\s*[:：]/i;
const H_SENT = /^\s*\*?(?:Sent|Date|Gesendet|Datum|Envoyé|Date d'envoi|Enviado|Fecha|Enviada em|Inviato|Data|Verzonden|Skickat|Sendt|发送时间|日期|寄件日期|送信日時|日時)\s*\*?\s*[:：]/i;
const H_TO = /^\s*\*?(?:To|An|À|A|Para|Aan|Till|Til|收件人|收件者|宛先|Subject|Betreff|Objet|Asunto|Oggetto|Assunto|Onderwerp|Ämne|Emne|主题|主旨|件名)\s*\*?\s*[:：]/i;
const RULE = /^\s*_{10,}\s*$/;

/** Phone and app footers that add nothing: folded with what follows them. */
const FOOTER = /^\s*(?:Sent from my (?:iPhone|iPad|Android|BlackBerry|Samsung|Galaxy|mobile|phone).{0,40}|Sent from (?:Mail|Outlook|Yahoo Mail|Gmail) for .{1,40}|Sent from \S+ Mail|Get Outlook for (?:iOS|Android)|Von meinem (?:iPhone|iPad|Android|Smartphone).{0,30}gesendet|Envoyé de mon (?:iPhone|iPad|Android|mobile|smartphone)|Enviado desde mi (?:iPhone|iPad|Android|móvil|celular|smartphone)|Inviato da(?:l mio)? (?:iPhone|iPad|Android|smartphone)|Enviado do meu (?:iPhone|iPad|Android|celular|smartphone)|Verzonden (?:vanaf|met) (?:mijn )?(?:iPhone|iPad|Android|smartphone)|iPhoneから送信|iPadから送信|发自我的\s?(?:iPhone|iPad|Android|手机)|從我的\s?(?:iPhone|iPad)傳送)\s*$/i;

/** A signature delimiter: "-- " by convention; a bare "--" is common too. */
const SIG = /^-- ?$/;

/** An attribution may be wrapped over two lines (Gmail wraps at 80): the
 *  number of lines it takes from `i`, or 0. */
export function attributionAt(lines: readonly string[], i: number): number {
  const one = lines[i]?.trim() ?? '';
  if (!one || one.length > 300) return 0;
  if (ATTRIBUTION.some((re) => re.test(one))) return 1;
  const next = lines[i + 1]?.trim() ?? '';
  if (next && !quoted(lines[i + 1]) && one.length + next.length <= 300 && ATTRIBUTION.some((re) => re.test(`${one} ${next}`))) return 2;
  return 0;
}

/** True when line i starts an Outlook header block: From, then Sent/Date and
 *  To/Subject within the next few lines. */
function headerAt(lines: readonly string[], i: number): boolean {
  if (!H_FROM.test(lines[i] ?? '')) return false;
  let sent = false, to = false;
  for (let j = i + 1; j < Math.min(lines.length, i + 8); j++) {
    if (H_SENT.test(lines[j])) sent = true;
    else if (H_TO.test(lines[j])) to = true;
  }
  return sent && to;
}

export interface TrimOptions {
  /** the message is a forward: what it forwards is the content */
  forward?: boolean;
}

/** Subjects a forward starts with, in the common clients' languages. */
export function isForward(subject: string): boolean {
  return /^\s*(?:(?:re|aw|sv|antw|r)\s*:\s*)*(?:fwd?|fw|wg|tr|rv|enc|i|doorst|vs|转发|轉寄|転送)\s*:/i.test(subject);
}

/** True when line i starts history that runs to the end of the body. */
function historyFrom(lines: readonly string[], i: number, n: number, forward: boolean): boolean {
  const line = lines[i];
  if (forward) return false;
  const a = attributionAt(lines, i);
  if (a) {
    // Quoted with ">": everything after must be (an answer below is not history).
    // Not quoted at all: some clients send the history bare.
    const rest = lines.slice(i + a, n).filter((l) => !blank(l));
    if (!rest.length) return false;
    return rest.every(quoted) || !rest.some(quoted);
  }
  if (ORIGINAL.test(line) || headerAt(lines, i)) return true;
  if (quoted(line)) {
    for (let j = i; j < n; j++) if (!blank(lines[j]) && !quoted(lines[j])) return false;
    return true;
  }
  return false;
}

/**
 * The trailing part of a plain-text body to fold, or null. `lines` comes from
 * bodyLines(). Deterministic and linear in practice (each candidate start is
 * checked against the end once; the first one found wins).
 */
export function findTrim(lines: readonly string[], opts: TrimOptions = {}): Trim | null {
  let n = lines.length;
  while (n > 0 && blank(lines[n - 1])) n--;
  if (!n) return null;
  const forward = !!opts.forward;

  let start = -1;
  let kind: TrimKind = 'quote';
  // The earliest line from which the rest is history. ">" runs are checked
  // once each from their first line; a later start inside the same run would
  // only hide less.
  let inQuote = false;
  for (let i = 0; i < n; i++) {
    const q = quoted(lines[i]);
    if (q && inQuote) continue;
    inQuote = q;
    if (blank(lines[i])) continue;
    // what follows a forward's own header is the forwarded message: content
    if (FORWARDED.test(lines[i])) return null;
    if (historyFrom(lines, i, n, forward)) { start = i; break; }
  }

  // A signature: the last delimiter, with only a few lines after it and no
  // quote (that would have been found above).
  if (start < 0) {
    for (let i = n - 1; i >= Math.max(0, n - 1 - SIG_MAX); i--) {
      if (SIG.test(lines[i])) { start = i; kind = 'signature'; break; }
    }
    if (start < 0) return null;
  } else {
    // Fold what only introduces the history: an Outlook rule, a phone footer,
    // a signature just above it.
    let s = start;
    for (;;) {
      let j = s - 1;
      while (j >= 0 && blank(lines[j])) j--;
      if (j < 0) break;
      if (RULE.test(lines[j]) || FOOTER.test(lines[j])) { s = j; continue; }
      let sig = -1;
      for (let k = j; k >= Math.max(0, j - SIG_MAX); k--) if (SIG.test(lines[k])) { sig = k; break; }
      if (sig >= 0 && !lines.slice(sig + 1, j + 1).some(quoted)) { s = sig; continue; }
      break;
    }
    start = s;
  }

  let hidden = 0;
  for (let i = start; i < n; i++) if (!blank(lines[i])) hidden++;
  if (hidden < MIN_HIDDEN) return null;
  // Never the only content: something before the trim the sender wrote.
  let own = false;
  for (let i = 0; i < start && !own; i++) {
    if (!blank(lines[i]) && !quoted(lines[i]) && !attributionAt(lines, i)) own = true;
  }
  if (!own) return null;
  return { start, end: n, kind, hidden };
}

// ── does the history repeat this conversation? ──────────────────────────

/** Words of a text with quote marks, attributions and headers removed, lower
 *  cased: what two copies of the same message have in common. */
export function contentWords(text: string): string[] {
  const out: string[] = [];
  const lines = bodyLines(text);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/^(?:\s{0,3}>\s?)+/, '');
    if (attributionAt(lines, i) || ORIGINAL.test(line) || H_FROM.test(line) || H_SENT.test(line) || H_TO.test(line)) continue;
    for (const w of line.toLowerCase().split(/[^\p{L}\p{N}]+/u)) if (w) out.push(w);
  }
  return out;
}

const SHINGLE = 5;
const shingles = (words: readonly string[]): string[] => {
  const out: string[] = [];
  if (words.length && words.length < SHINGLE) out.push(words.join(' '));
  for (let i = 0; i + SHINGLE <= words.length; i++) out.push(words.slice(i, i + SHINGLE).join(' '));
  return out;
};

/**
 * True when most of `hidden` (the trimmed text) already appears in `earlier`
 * (the bodies of the conversation's earlier messages): five-word runs, at
 * least half of them found.
 */
export function repeats(hidden: string, earlier: readonly string[]): boolean {
  const mine = shingles(contentWords(hidden));
  if (!mine.length || !earlier.length) return false;
  const seen = new Set<string>();
  for (const e of earlier) for (const s of shingles(contentWords(e))) seen.add(s);
  let found = 0;
  for (const s of mine) if (seen.has(s)) found++;
  return found * 2 >= mine.length;
}

/** Folded until the reader asks: every signature; a quote that repeats the
 *  conversation, or is long. A short quote of something not here is context
 *  the reader has nowhere else, so it stays open. */
export function foldByDefault(trim: Trim, repeated: boolean): boolean {
  return trim.kind === 'signature' || repeated || trim.hidden >= LONG_QUOTE;
}

// ── HTML: what the common clients wrap their history in ──────────────────

/**
 * How an element of a message's HTML takes part in trimming, from its SOURCE
 * attributes (the sanitizer keeps no id): 'block' folds the element; 'rest'
 * folds it and everything after it in its parent (Outlook puts the history
 * after a marker, not inside it); '' is not a quote.
 */
export function quoteMarker(tag: string, id: string, cls: string, type: string): '' | 'block' | 'rest' {
  const c = ` ${cls.toLowerCase()} `;
  const plainId = id.replace(/^x_/, '');
  if (plainId === 'divRplyFwdMsg' || plainId === 'appendonsend' || plainId === 'mail-editor-reference-message-container' || plainId === 'OLK_SRC_BODY_SECTION') return 'rest';
  if (/ (?:gmail_quote|gmail_quote_container|yahoo_quoted|moz-cite-prefix|protonmail_quote|zmail_extra|ms-outlook-mobile-reference-message) /.test(c)) return 'block';
  if (tag === 'blockquote' && type.toLowerCase() === 'cite') return 'block';
  return '';
}

/** A short line that introduces quoted history ("On ... wrote:"). */
export function isAttribution(text: string): boolean {
  const s = text.replace(/\s+/g, ' ').trim();
  return s.length > 0 && s.length <= 300 && ATTRIBUTION.some((re) => re.test(s));
}
