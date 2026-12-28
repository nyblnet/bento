// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Protected sheets and ranges — the DOM half. protect.ts holds the format and
// the one decision; this file draws it: the refusal and warning dialogs, the
// Protection section of the properties panel, the "Show protected ranges"
// hatching, and the editor gate.
//
// Every string reaches the screen through textContent. A range's description
// and ref are document content — attacker-controlled in an untrusted file —
// so neither is ever interpolated into markup or an attribute selector.

import './protect.css'
import { t } from './i18n.ts'
import { openDialog } from './dialog.ts'
import { rangeKeys, type CellRange, type PanelKit } from './cellprops.ts'
import { boxRef } from './datavalid.ts'
import { ICONS } from './icons.ts'
import {
  addRangePatch, cellProtection, installGuard, isUnlocked, lockPatch, mintRangeId,
  protectSheetPatch, protectedRanges, rangeBox, removeRangePatch, sheetProtection,
  type GuardHandle, type Hit, type ProtectMode, allowFilterPatch, mayFilter
} from './protect.ts'
import type { Grid } from './grid.ts'
import type { Patch, Store } from './store.ts'
import type { CanvasSheet, Sheet } from './model.ts'

/** Excel's own sentence, minus the password clause — there is no password. */
export const blockMessage = (): string =>
  t('The cell or chart you’re trying to change is on a protected sheet. To make a change, unprotect the sheet.')

/** What the reader ran into, in one line under the headline. */
function hitLine(h: Hit): string {
  if (h.by === 'range' && h.range) {
    const what = h.range.desc?.trim() ? h.range.desc.trim() : h.range.ref
    return t('Protected range: {range} on {sheet}', { range: what, sheet: h.sheetName })
  }
  return t('Protected sheet: {sheet}', { sheet: h.sheetName })
}

/** The block dialog: Excel's refusal, one OK. */
export function showBlocked(hits: readonly Hit[]): void {
  const d = openDialog(t('Protected'))
  d.card.classList.add('dx-protect-dialog')
  d.card.dataset.protect = 'block'
  d.card.append(d.h(t('Protected')))
  const msg = hits.some((h) => h.by === 'sheet')
    ? blockMessage()
    : t('The cell you’re trying to change is in a protected range. To make a change, remove the protection.')
  d.card.append(d.note(msg))
  for (const h of hits.slice(0, 3)) d.card.append(d.note(hitLine(h)))
  d.card.append(d.actions(d.button(t('OK'), d.close)))
  d.mount()
}

/** The warn dialog: Sheets' "Show a warning", with Edit anyway. */
export function showWarning(hits: readonly Hit[], anyway: () => void, not?: () => void): void {
  const d = openDialog(t('Protected'))
  d.card.classList.add('dx-protect-dialog')
  d.card.dataset.protect = 'warn'
  d.card.append(d.h(t('You are trying to edit a protected cell')))
  d.card.append(d.note(t('This part of the sheet is protected so it is not changed by accident.')))
  for (const h of hits.slice(0, 3)) d.card.append(d.note(hitLine(h)))
  let went = false
  const cancel = d.button(t('Cancel'), d.close)
  const go = d.button(t('Edit anyway'), () => { went = true; d.close(); anyway() })
  go.dataset.protectAct = 'anyway'
  d.card.append(d.actions(cancel, go))
  // (Cancel, Escape, a click beside it, another dialog in its place)
  if (not) new MutationObserver((_, o) => { if (!d.back.isConnected) { o.disconnect(); if (!went) not() } }).observe(document.body, { childList: true })
  d.mount()
  cancel.focus()
}

// --- the guard, installed --------------------------------------------------

/** "Show protected ranges" — VIEW state: never in the document, never synced. */
let showing = false

export interface ProtectionUi {
  guard: GuardHandle
  /** repaint the hatching after a change to `showing` */
  refresh(): void
}

/**
 * Install the guard on the store and the gate on the grid. Refusals open their
 * dialog on the next task, after the editor that caused them has finished
 * tearing itself down and moving focus — otherwise the grid would take the
 * focus straight back from the dialog's button.
 */
export function mountProtection(store: Store, grid: Grid): ProtectionUi {
  const later = (fn: () => void): void => { setTimeout(fn, 0) }
  const guard = installGuard(store, (d: ProtectMode, hits: Hit[], patches: Patch[]) => {
    const text = store.entering, lost = (): void => { if (text?.trim()) grid.onEditLost?.('locked', text) }
    if (d === 'block') { lost(); later(() => showBlocked(hits)) } else later(() => showWarning(hits, () => guard.editAnyway(patches), lost))
  })

  // Block refuses BEFORE the editor opens, as Excel's does on the first key:
  // nothing is typed and then thrown away. Warn lets the editor open and asks
  // at commit, with the typed value kept for Edit anyway.
  grid.editGate = (sheetId, key) => {
    const sheet = store.doc.sheets.find((s) => s.id === sheetId)
    if (!sheet) return true
    let hit: Hit | null = null
    if (key && sheet.kind === 'canvas') hit = cellProtection(store.doc, sheet, key)
    else {
      const sp = sheetProtection(sheet)
      if (sp) hit = { sheet: sheet.id, sheetName: sheet.name, by: 'sheet', mode: sp.mode }
    }
    if (hit && hit.mode === 'block') { later(() => showBlocked([hit!])); return false }
    return true
  }

  const paintHatch = (): void => {
    const s = grid.canvas
    const cells = document.querySelectorAll<HTMLElement>('.dx-grid .dg-cell[data-key]')
    for (const el of cells) {
      const key = el.dataset.key ?? ''
      const on = showing && !!s && !!cellProtection(store.doc, s, key)
      el.classList.toggle('dx-protected', on)
    }
  }
  const prev = grid.onPaint
  grid.onPaint = () => { prev?.(); paintHatch() }
  return { guard, refresh: paintHatch }
}

// --- the panel section -------------------------------------------------------

export interface ProtectionSectionHost {
  host: HTMLElement
  kit: PanelKit
  store: Store
  sheet: Sheet
  /** the selection, on a spreadsheet; absent on a dataset */
  ranges?: readonly CellRange[]
  readOnly: boolean
  commit(p: Patch | Patch[]): void
  /** repaint the grid's hatching (view state changed) */
  refresh(): void
  rerender(): void
}

const modeLabel = (m: ProtectMode): string => m === 'warn' ? t('Show a warning') : t('Block edits')

/**
 * Protection: the Locked box for the selection, protect/unprotect the sheet,
 * the protected ranges and the "Show protected ranges" view. Honest about what
 * it is in one sentence, because a reader who thinks it is security will put
 * something behind it that it cannot hold.
 */
export function buildProtectionSection(ctx: ProtectionSectionHost): void {
  const { host, kit, sheet, readOnly } = ctx
  kit.section(host, t('Protection'))
  const wrap = document.createElement('div')
  wrap.className = 'dx-protect'
  host.appendChild(wrap)
  const sp = sheetProtection(sheet)
  const canvas = sheet.kind === 'canvas' ? sheet as CanvasSheet : null

  // Locked — Excel's Format Cells ▸ Protection ▸ Locked, ticked by default.
  if (canvas && ctx.ranges) {
    const keys = rangeKeys(ctx.ranges)
    const locked = keys.length ? !keys.every((k) => isUnlocked(canvas.cells[k])) : true
    const box = kit.check(locked, (v) => {
      const p = lockPatch(canvas, keys, v)
      if (p) ctx.commit(p)
      ctx.rerender()
    })
    box.disabled = readOnly || !!sp
    box.dataset.dpField = 'locked'
    kit.row(wrap, t('Locked'), box)
    kit.note(wrap, sp
      ? t('Unprotect the sheet to change which cells are locked.')
      : t('Locked takes effect when the sheet is protected. Untick it for the cells people should still fill in.'))
  }

  const mode = kit.select(
    [['off', t('Off')] as const, ['warn', modeLabel('warn')] as const, ['block', modeLabel('block')] as const],
    sp ? sp.mode : 'off',
    (v) => {
      const p = protectSheetPatch(sheet, v === 'off' ? null : v as ProtectMode)
      if (p) ctx.commit(p)
      ctx.rerender()
    })
  mode.disabled = readOnly
  mode.dataset.dpField = 'protect-sheet'
  kit.row(wrap, t('Protect sheet'), mode)
  if (canvas && sp) {
    const box = kit.check(mayFilter(sheet), (v) => { const p = allowFilterPatch(sheet, v); if (p) ctx.commit(p); ctx.rerender() })
    box.disabled = readOnly
    box.dataset.dpField = 'protect-filter'
    kit.row(wrap, t('People may filter'), box)
    kit.note(wrap, t('A filter hides rows for everybody and changes no cell. Sorting stays off, because it does.'))
  }

  if (canvas) {
    const list = protectedRanges(sheet)
    for (const r of list) {
      const row = document.createElement('div')
      row.className = 'dx-protect-range'
      const lock = document.createElement('span')
      lock.className = 'dx-protect-ico'
      lock.innerHTML = ICONS.lock // a constant from icons.ts, never document content
      const label = document.createElement('span')
      label.className = 'dx-protect-ref'
      const ok = !!rangeBox(ctx.store.doc, sheet, r.ref)
      label.textContent = r.desc?.trim() ? `${r.desc.trim()} · ${r.ref}` : r.ref
      if (!ok) label.title = t('This range does not name any cells on this sheet.')
      const m = document.createElement('span')
      m.className = 'dx-protect-mode'
      m.textContent = modeLabel(r.mode === 'warn' ? 'warn' : 'block')
      const del = document.createElement('button')
      del.className = 'dp-btn'
      del.type = 'button'
      del.textContent = t('Remove')
      del.disabled = readOnly
      del.addEventListener('click', () => { ctx.commit(removeRangePatch(sheet, r.id)); ctx.rerender() })
      row.append(lock, label, m, del)
      wrap.appendChild(row)
    }
    const add = document.createElement('button')
    add.className = 'dp-btn dp-block'
    add.type = 'button'
    add.dataset.protectAct = 'add-range'
    add.textContent = t('Protect range…')
    add.disabled = readOnly
    add.addEventListener('click', () => openRangeDialog(ctx, canvas))
    wrap.appendChild(add)

    const show = kit.check(showing, (v) => { showing = v; ctx.refresh() })
    show.dataset.dpField = 'show-protected'
    kit.row(wrap, t('Show protected ranges'), show)
  }

  kit.note(wrap, t('Protection prevents accidental edits. It is not security: anyone who can edit this workbook can turn it off, older versions of Dash ignore it, and collaborators’ edits are not blocked.'))
}

/** Protect range…: the range (selection, A1 or a defined name), a description, a mode. */
function openRangeDialog(ctx: ProtectionSectionHost, sheet: CanvasSheet): void {
  const d = openDialog(t('Protect range'))
  d.card.classList.add('dx-protect-dialog')
  d.card.append(d.h(t('Protect range')))
  const r0 = ctx.ranges?.[0]
  const sel = r0
    ? boxRef({
      top: Math.min(r0.anchor.row, r0.head.row), bottom: Math.max(r0.anchor.row, r0.head.row),
      left: Math.min(r0.anchor.col, r0.head.col), right: Math.max(r0.anchor.col, r0.head.col),
    })
    : 'A1'
  let ref = sel
  let desc = ''
  let mode: ProtectMode = 'warn'
  const refIn = ctx.kit.text(ref, (v) => { ref = v })
  refIn.dataset.protectField = 'ref'
  refIn.placeholder = t('A1:B10 or a name')
  const descIn = ctx.kit.text('', (v) => { desc = v })
  descIn.dataset.protectField = 'desc'
  const modeSel = ctx.kit.select(
    [['warn', modeLabel('warn')] as const, ['block', modeLabel('block')] as const], mode,
    (v) => { mode = v === 'block' ? 'block' : 'warn' })
  modeSel.dataset.protectField = 'mode'
  const err = d.note('')
  d.card.append(d.row(t('Range'), refIn), d.row(t('Description'), descIn), d.row(t('When edited'), modeSel), err)
  const save = d.button(t('Protect'), () => {
    // read the fields directly as well: a change event may not have fired yet
    ref = refIn.value.trim() || ref
    desc = descIn.value
    mode = modeSel.value === 'block' ? 'block' : 'warn'
    if (!rangeBox(ctx.store.doc, sheet, ref)) {
      err.textContent = t('That is not a range or a name on this sheet.')
      return
    }
    const entry = {
      id: mintRangeId(sheet), ref,
      ...(desc.trim() ? { desc: desc.trim().slice(0, 200) } : {}),
      mode,
    }
    d.close()
    ctx.commit(addRangePatch(sheet, entry))
    ctx.rerender()
  })
  save.dataset.protectAct = 'save-range'
  d.card.append(d.actions(d.button(t('Cancel'), d.close), save))
  d.mount()
  refIn.focus()
  refIn.select()
}
