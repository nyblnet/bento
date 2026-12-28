// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The More menu (⋯ at the end of the bar), in SECTIONS.
//
// WHY SECTIONS. Every feature that has no button of its own lands here, and
// each was appended where its author happened to stand: with all of draw's
// branches together the menu had 26 rows in one run, 1054 px tall in a 900 px
// window, and its last rows (the palette, the shortcuts, About) could not be
// reached at all. So the menu is a list of sections in a fixed order, each
// row names its section, and the popup scrolls inside the window
// (`bkm-scroll`, kernel/src/ui/menu.css; the height is capped in styles of
// our own, scoped to `.d-more`).
//
// HOW TO ADD A ROW (from any module, at mount, in any order):
//
//   more.add({ section: 'export', label: () => t(PNG_WORDS), run: () => images.dialog() })
//   more.add({ section: 'view', label: () => t(FIND_WORDS), key: 'Mod+F', run: find.open })
//
// `label` is a function, called each time the menu opens (the words follow
// the language and the state: "Snap to grid: on"). `key` is a chord in
// commands.ts's notation; the row shows it right-aligned through keyLabel(),
// never in the words ("(⌘F)" says ⌘ to a Windows reader). `off` dims a row,
// `show` leaves it out. Rows keep their order of adding within a section;
// a section with no row is not drawn.
//
// THE SECTIONS, and what goes where:
//   file      the drawing as a file: save a copy, a password, replace it
//   insert    things put on the page: templates, an image, a flowchart
//   import    other tools' files: draw.io, Excalidraw
//   export    the page out: SVG, PNG, copied as text or JSON
//   arrange   the page re-laid: re-route, tidy up
//   view      how it is shown: present, find, snap, the theme
//   help      the palette, the shortcuts, About
//
// FOCUS. Choosing a row closes the menu, and the row that had the focus is
// gone with it. Unless the row opened something that took the focus (a
// dialog, the palette), the canvas gets it back, so the keys keep working.

import { createMenu, type Menu } from '../../kernel/src/ui/menu.ts'
import './commands.css'
import { keyLabel } from './commands.ts'
import { msg } from './msg.ts'
import { t } from './i18n.ts'

export type MoreSection = 'file' | 'insert' | 'import' | 'export' | 'arrange' | 'view' | 'help'

/** The sections, in the order they are shown, with their headings. */
export const MORE_SECTIONS: Array<[MoreSection, string]> = [
  ['file', msg('File')], ['insert', msg('Insert')], ['import', msg('Import')], ['export', msg('Export')],
  ['arrange', msg('Arrange')], ['view', msg('View')], ['help', msg('Help')],
]

export interface MoreItem {
  section: MoreSection
  /** the words, translated when the menu opens */
  label: () => string
  run: () => void
  /** a chord ('Mod+K', '?'), shown at the end of the row */
  key?: string
  /** a second line that explains */
  hint?: () => string
  /** present but cannot run now */
  off?: () => boolean
  /** left out now */
  show?: () => boolean
  /** (integration) rows a feature writes itself into the kernel menu, as
   *  workshopui.ts fillMenu does; `label` and `run` are then unused */
  fill?: (menu: Menu) => void
}

export interface MoreMenu {
  readonly menu: Menu
  add(item: MoreItem): void
}

/** Give the canvas the focus back when a menu row left it nowhere: on the
 *  body, or inside a popup that has just closed. A row that opened a dialog
 *  or the palette keeps it there. */
export function focusBack(canvas: HTMLElement, closed?: HTMLElement): void {
  const a = document.activeElement
  if (!a || a === document.body || a === document.documentElement || (closed && closed.contains(a))) canvas.focus({ preventScroll: true })
}

/** Show a chord at the end of a kernel menu row, the way the right-click
 *  menu does. Hidden where there is no keyboard to press it with. */
export function appendKey(row: HTMLElement, chord: string): HTMLElement {
  const k = document.createElement('kbd')
  k.className = 'd-more-key'
  k.textContent = keyLabel(chord)
  row.append(k)
  return row
}

export function createMoreMenu(canvas: HTMLElement): MoreMenu {
  const rows: MoreItem[] = []
  const more = createMenu('', t('More'), {
    alignEnd: true,
    menuClass: 'bkm-scroll d-more',
    fill: (popup) => {
      // the popup opens under its button, which is lower when the bar wraps
      // onto two rows: the cap is measured from there, not from the top
      const below = Math.max(120, Math.floor(innerHeight - more.trigger.getBoundingClientRect().bottom - 16))
      popup.style.setProperty('--bkm-max-height', `min(calc(100dvh - 72px), ${below}px)`)
      let first = true
      for (const [section, name] of MORE_SECTIONS) {
        const here = rows.filter((r) => r.section === section && (r.show?.() ?? true))
        if (!here.length) continue
        if (!first) more.separator()
        first = false
        const group = document.createElement('div')
        group.className = 'd-more-group'
        group.setAttribute('role', 'group')
        group.dataset.section = section
        const head = document.createElement('div')
        head.className = 'd-more-head'
        head.id = `d-more-${section}`
        head.textContent = t(name)
        head.setAttribute('aria-hidden', 'true')
        group.setAttribute('aria-labelledby', head.id)
        group.append(head)
        for (const r of here) {
          if (r.fill) {
            // the rows it writes land at the popup's end: move them into this section
            const before = new Set(popup.children)
            r.fill(more)
            for (const c of [...popup.children]) if (!before.has(c)) group.append(c)
            continue
          }
          const b = more.item(r.label(), () => { r.run(); focusBack(canvas, popup) }, { off: r.off?.(), hint: r.hint?.() })
          if (r.key) appendKey(b, r.key)
          group.append(b)
        }
        popup.append(group)
      }
    },
  })
  return { menu: more, add: (item) => { rows.push(item) } }
}
