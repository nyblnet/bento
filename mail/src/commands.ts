// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// KEYS ARE COMMANDS, as in slides: every keyed action is one entry here. The
// keyboard dispatches through the list, the shortcut sheet and the tooltips
// read their keys from it, and the File menu runs entries by id. A key cannot
// work without being listed, and the sheet cannot list a key that does nothing.
//
// Labels are functions: built at import time they would freeze in whatever
// locale was current before the viewer's own was resolved.

import type { ViewName } from './ctx.ts';

export type CommandGroup = 'file' | 'app' | 'go' | 'triage' | 'write' | 'calendar';

export interface Command {
  id: string;
  /** the name a person reads: in the sheet, a menu, a tooltip */
  label: () => string;
  group: CommandGroup;
  /** the `KeyboardEvent.key` values that run it, with no modifier held */
  keys?: string[];
  /** the shortcut as shown, when it has a modifier (`⌘S`); otherwise `keys` */
  shown?: string;
  /** a two-key sequence, typed one key after the other ('g', 'i'): see keyseq.ts */
  seq?: string[];
  /** the short name in the sequence hint ("Inbox"); absent: `label` */
  short?: () => string;
  /** only in this view; absent: everywhere */
  view?: ViewName;
  /** false when it cannot run now (nothing selected, nothing to undo) */
  enabled?: () => boolean;
  run: () => void;
}

export class Commands {
  #list: Command[] = [];
  #byId = new Map<string, Command>();
  #sources: Array<() => Command[]> = [];

  /** Commands made fresh each time the palette opens (one per folder, one
   *  per label): the palette offers them, no key runs them. */
  addSource(fn: () => Command[]): void { this.#sources.push(fn); }

  /** What the palette offers in `view`: every command for it that can run now. */
  offered(view: ViewName): Command[] {
    const all = [...this.#list, ...this.#sources.flatMap((f) => f())];
    return all.filter((c) => (!c.view || c.view === view) && (!c.enabled || c.enabled()));
  }

  /** Add commands. A second entry with the same id replaces the first. */
  add(...cmds: Command[]): void {
    for (const c of cmds) {
      const old = this.#byId.get(c.id);
      if (old) this.#list.splice(this.#list.indexOf(old), 1, c);
      else this.#list.push(c);
      this.#byId.set(c.id, c);
    }
  }

  get(id: string): Command | undefined { return this.#byId.get(id); }

  /** Every command, in the order added. */
  all(): readonly Command[] { return this.#list; }

  /** Run one by id. False when it is unknown or cannot run now. */
  run(id: string): boolean {
    const c = this.#byId.get(id) ?? this.#sources.flatMap((f) => f()).find((x) => x.id === id);
    if (!c || (c.enabled && !c.enabled())) return false;
    c.run();
    return true;
  }

  /** The command an unmodified key runs in `view`, if any. Two may share a key
   *  when one only applies for a while (z: Undo, and Undo send while a message
   *  waits): the one added last wins while it is enabled. */
  forKey(key: string, view: ViewName): Command | undefined {
    const on = this.#list.filter((c) => (!c.view || c.view === view) && c.keys?.includes(key));
    return [...on].reverse().find((c) => !c.enabled || c.enabled()) ?? on[0];
  }

  /** How the shortcut reads, for a tooltip: '' when it has none. */
  keyText(id: string): string {
    const c = this.#byId.get(id);
    if (!c) return '';
    return c.shown ?? (c.keys?.length ? keyName(c.keys[0]) : '');
  }
}

const fold = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * How well `text` answers `query`; -1 is not at all. EVERY typed word must
 * start a word of the name, or (three letters or more) be inside one. Slides'
 * palette takes letters scattered through the name; here Enter runs the first
 * row, and words meant as a search ("rental") must not find Delete by chance.
 */
export function wordScore(query: string, text: string): number {
  const q = fold(query).split(/\s+/).filter(Boolean);
  const s = fold(text);
  let score = 0;
  for (const w of q) {
    let at = -1, i = s.indexOf(w);
    for (; i >= 0; i = s.indexOf(w, i + 1)) if (i === 0 || !/[\p{L}\p{N}]/u.test(s[i - 1])) { at = i; break; }
    if (at >= 0) score += at === 0 ? 4 : 3;
    else if (w.length >= 3 && s.includes(w)) score += 1;
    else return -1;
  }
  return score - s.length * 0.01;
}

/** The palette's order: matches by score; with no query, recently used first. */
export function rank(cmds: Command[], query: string, recent: string[]): Command[] {
  if (!query.trim()) {
    const r = (c: Command) => { const i = recent.indexOf(c.id); return i < 0 ? 1e9 : i; };
    return cmds.map((c, i) => ({ c, i })).sort((a, b) => r(a.c) - r(b.c) || a.i - b.i).map((x) => x.c);
  }
  return cmds
    .map((c) => ({ c, s: wordScore(query, c.label()) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.c);
}

/** On an Apple keyboard Ctrl with a letter edits text (Ctrl+K deletes to the
 *  end of the line, Ctrl+B goes back a letter): only ⌘ is a shortcut there. */
export const appleKeys = (): boolean => /Mac|iPhone|iPad/.test(navigator.platform);

/** A key as a person reads it. Letters stay lower case: an upper-case A
 *  reads as Shift+A, which is a different key. */
export function keyName(key: string): string {
  return ({ ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Enter: '↵', Escape: 'Esc', ' ': 'Space' } as Record<string, string>)[key]
    ?? key;
}

/** A label with its shortcut, for a tooltip: "Archive (E)". */
export function withKey(label: string, key: string): string {
  return key ? `${label} (${key})` : label;
}
