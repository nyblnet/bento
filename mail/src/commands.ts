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
    const c = this.#byId.get(id);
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
