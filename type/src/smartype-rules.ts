// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Smart typography — the RULES, as a pure function.
//
// What Word's AutoCorrect, Pages and iA Writer do as you type: a straight quote
// becomes a curly one facing the right way, two hyphens become an em dash,
// three dots an ellipsis. Kept apart from the wiring (smartype.ts) so every
// context can be pinned in a node rig without a browser.
//
// THE CONTRACT. `smartRule(before)` is handed the block's text up to and
// including the character just typed (the caret is at its end). It returns the
// span of `before` to replace and what to put there, or null. Offsets are into
// `before`, so into the block's text, because `before` is a prefix of it.
//
// DECISIONS, each one deliberate:
//
//  · English quotes (“ ” ‘ ’). Quote style is DOCUMENT content — two co-authors
//    must not produce two styles in one contract — and bento/type has no
//    document language field to key « » or „ “ off. The viewer's locale is the
//    wrong key (it follows the reader, not the text). So: one style, and a
//    per-viewer switch to turn substitution off. A language-aware style waits
//    for a document language field (listed for the maintainer in the PR).
//  · No primes. 5'10" becomes 5’10” as in Word; ′ ″ are rare in prose and
//    "in 1990" followed by a closing quote must not become a double prime.
//  · An apostrophe before a digit: ‘ typed at a word start and followed by a
//    digit is turned round to ’ when the digit arrives ('90s → ’90s), and
//    rock 'n' roll gets ’n’. Both are the cases Word gets wrong.
//  · (c) and (r) are NOT converted. Contracts enumerate sub-clauses as (a),
//    (b), (c) … and Word's © there is the most complained-about AutoCorrect in
//    legal drafting. (tm) → ™ is kept: nothing enumerates with it.
//  · No fractions (1/2 is also a date) and no -> arrows: both surprise more
//    often than they help in the documents this app is for.
//  · Dashes: `--` → — (em dash, Word's "word--word"), and a hyphen standing
//    alone between spaces becomes – (en dash, "1990 - 1995", "this - that")
//    when the space after it is typed, as Word does.

export interface SmartEdit { from: number; to: number; insert: string }

/** Characters after which a quote OPENS rather than closes. */
const OPENS_AFTER = /[\s([{<\u2014\u2013\-/\u201c\u2018\u00ab\u2039]/;

const isWordChar = (c: string): boolean => /[\p{L}\p{N}]/u.test(c);

export function smartRule(before: string): SmartEdit | null {
  const n = before.length;
  if (!n) return null;
  const ch = before[n - 1];
  const prev = n >= 2 ? before[n - 2] : '';

  if (ch === '"') {
    const open = prev === '' || OPENS_AFTER.test(prev);
    return { from: n - 1, to: n, insert: open ? '\u201c' : '\u201d' };
  }
  if (ch === "'") {
    const open = prev === '' || OPENS_AFTER.test(prev);
    // rock ‘n' roll → rock ’n’ roll: an opened ‘ before a lone n is the
    // elision of "and", and both of its marks are apostrophes.
    if (!open && prev.toLowerCase() === 'n' && n >= 4 && before[n - 3] === '\u2018'
        && (n === 4 || /\s/.test(before[n - 4]))) {
      return { from: n - 3, to: n, insert: '\u2019' + prev + '\u2019' };
    }
    return { from: n - 1, to: n, insert: open ? '\u2018' : '\u2019' };
  }
  // '90s: the digit after a word-initial ‘ turns it into an apostrophe.
  if (/[0-9]/.test(ch) && prev === '\u2018' && (n === 2 || !isWordChar(before[n - 3]))) {
    return { from: n - 2, to: n - 1, insert: '\u2019' };
  }
  if (ch === '-' && prev === '-' && (n === 2 || before[n - 3] !== '-')) {
    return { from: n - 2, to: n, insert: '\u2014' };
  }
  if (ch === '.' && before.endsWith('...') && (n === 3 || before[n - 4] !== '.')) {
    return { from: n - 3, to: n, insert: '\u2026' };
  }
  // "this - that": the space after a lone, space-separated hyphen that follows
  // a word. Not at the start of a block, where "- " is a list (#1148's).
  if (ch === ' ' && prev === '-' && n >= 4 && before[n - 3] === ' ' && !/\s/.test(before[n - 4])) {
    return { from: n - 2, to: n - 1, insert: '\u2013' };
  }
  if (ch === ')' && n >= 4 && before.slice(n - 4).toLowerCase() === '(tm)') {
    return { from: n - 4, to: n, insert: '\u2122' };
  }
  return null;
}

/**
 * Is the caret inside something being typed that must stay literal — a URL or
 * an e-mail address? The current "word" is what runs back to the last space.
 */
export function inLiteralToken(before: string): boolean {
  const word = before.slice(before.search(/\S*$/));
  return /^(?:[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:)/i.test(word) || /:\/\//.test(word);
}
