// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// TWO-KEY SEQUENCES ("g then i"), the Gmail and Superhuman habit. Pure: no
// DOM, no timers of its own, a clock passed in, so the rules are checked in
// node (scripts/test-mail-keyseq.ts). The hint under the window and the wiring
// into the app's keydown are in goto.ts.
//
// The rules, each a row in the rig:
//   - A sequence is declared on its Command (`seq: ['g', 'i']`), so the
//     shortcut sheet lists it and nothing keyed is unlisted (commands.ts).
//   - A first key starts waiting only when some sequence in this view begins
//     with it AND no single-key command in this view already uses it: a
//     sequence never shadows a plain key.
//   - The wait lasts TIMEOUT ms. A second key after that is an ordinary key.
//   - Esc while waiting cancels, and is used up (it does not also close the
//     open conversation).
//   - A second key that completes no sequence ends the wait and is used up:
//     nothing runs. "g e" must not archive because the g was forgotten.
//   - Shift, Control, Alt and Meta alone neither complete nor cancel (Shift is
//     on its way to a capital).
//   - A held first key's repeats are not second keys: holding g a moment too
//     long keeps the wait instead of ending it.
//   - The caller never feeds a key typed into a field or held with a modifier
//     (views.ts); it calls cancel() instead.

import type { Command } from './commands.ts';
import type { ViewName } from './ctx.ts';

export const TIMEOUT = 1200;

export type SeqResult =
  /** not a sequence key: handle it as usual */
  | { kind: 'pass' }
  /** a first key: waiting for the second; `next` are the commands it can finish */
  | { kind: 'wait'; prefix: string; next: Command[] }
  /** a sequence completed: run `cmd` */
  | { kind: 'run'; cmd: Command }
  /** the wait ended with nothing run (Esc, or a key that completes nothing) */
  | { kind: 'cancel' };

const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'OS', 'Hyper', 'Super']);

const inView = (c: Command, view: ViewName) => !c.view || c.view === view;
const usable = (c: Command) => !c.enabled || c.enabled();

export class KeySeq {
  #prefix = '';
  #at = 0;
  readonly #all: () => readonly Command[];
  readonly #now: () => number;
  readonly #timeout: number;

  constructor(all: () => readonly Command[], now: () => number = () => Date.now(), timeout = TIMEOUT) {
    this.#all = all;
    this.#now = now;
    this.#timeout = timeout;
  }

  /** The first key being waited on, or '' (also once the wait has run out). */
  get pending(): string {
    if (this.#prefix && this.#now() - this.#at > this.#timeout) this.#prefix = '';
    return this.#prefix;
  }

  /** Stop waiting. True when something was waited on. */
  cancel(): boolean {
    const was = this.pending !== '';
    this.#prefix = '';
    return was;
  }

  /** The commands `prefix` can be finished into in `view`, in the order added. */
  next(prefix: string, view: ViewName): Command[] {
    return this.#all().filter((c) => c.seq?.length === 2 && c.seq[0] === prefix && inView(c, view) && usable(c));
  }

  /** One unmodified key, not typed into a field; `repeat` when it is a held
   *  key's auto-repeat (KeyboardEvent.repeat). */
  feed(key: string, view: ViewName, repeat = false): SeqResult {
    const prefix = this.pending;
    if (prefix) {
      if (MODIFIERS.has(key) || (repeat && key === prefix)) return { kind: 'wait', prefix, next: this.next(prefix, view) };
      this.#prefix = '';
      if (key === 'Escape') return { kind: 'cancel' };
      const cmd = this.next(prefix, view).find((c) => c.seq![1] === key);
      return cmd ? { kind: 'run', cmd } : { kind: 'cancel' };
    }
    const all = this.#all();
    if (all.some((c) => inView(c, view) && c.keys?.includes(key))) return { kind: 'pass' };
    const next = this.next(key, view);
    if (!next.length) return { kind: 'pass' };
    this.#prefix = key;
    this.#at = this.#now();
    return { kind: 'wait', prefix: key, next };
  }
}
