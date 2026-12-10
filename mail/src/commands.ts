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

  /** The command an unmodified key runs in `view`, if any. */
  forKey(key: string, view: ViewName): Command | undefined {
    return this.#list.find((c) => (!c.view || c.view === view) && c.keys?.includes(key));
  }

  /** How the shortcut reads, for a tooltip: '' when it has none. */
  keyText(id: string): string {
    const c = this.#byId.get(id);
    if (!c) return '';
    return c.shown ?? (c.keys?.length ? keyName(c.keys[0]) : '');
  }
}

/**
 * Subsequence score, slides' (editor/commands.ts): every query character must
 * appear in order; runs and word starts score higher. -1 = no match.
 */
export function fuzzy(query: string, text: string): number {
  const q = query.toLowerCase().replace(/\s+/g, '');
  const s = text.toLowerCase();
  if (!q) return 0;
  let score = 0, at = -1, run = 0;
  for (const ch of q) {
    const i = s.indexOf(ch, at + 1);
    if (i < 0) return -1;
    run = i === at + 1 ? run + 1 : 0;
    score += 1 + run * 2 + (i === 0 || /[\s\-—·(▸/]/.test(s[i - 1]) ? 3 : 0);
    at = i;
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
    .map((c) => ({ c, s: Math.max(fuzzy(query, c.label()), fuzzy(query, c.id.replace(/[.-]/g, ' ')) - 1) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.c);
}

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
