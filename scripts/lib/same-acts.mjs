// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// One random act after another in several windows of one app at once, by what a person has: the
// mouse and the keyboard. What can be clicked is asked of the page, so every button, menu and
// field of the app takes part without a list of them here. Used by test-same-as-alone-browser.mjs.

/** Never pressed: what leaves the document, asks the system for something, or is about sharing itself. */
const NOT = /shar|live|invite|sync|save|download|export|print|\bpdf\b|open|import|paste|\bcopy\b|copied|clipboard|password|encrypt|update|about|language|present|slide ?show|full.?screen|record|json|markdown|\bword\b|html|image file|upload|browse|choose a file|new space|new document|new deck|duplicate as|history|version|reload|offline|edited|signed|account|passkey|https?:|picture|photo|video|audio|\bfile\b|feedback|report|github|website/i

/** In the page: everything that can be clicked now, topmost at its middle. */
export const listTargets = (not) => {
  const NOT = new RegExp(not, 'i'), out = [], count = new Map()
  const sel = 'button,[role=button],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox],[role=option],[role=tab],[role=switch],[role=checkbox],[role=treeitem],input,select,textarea,summary,[contenteditable=true],[contenteditable=""],[data-edit],[data-id],[data-el-id],td,th,a[href^="#"]'
  for (const el of document.querySelectorAll(sel)) {
    if (el.disabled || el.getAttribute('aria-disabled') === 'true' || el.type === 'file' || el.type === 'color') continue
    const r = el.getBoundingClientRect()
    if (r.width < 4 || r.height < 4 || r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) continue
    const x = Math.min(innerWidth - 2, Math.max(2, r.left + r.width / 2)), y = Math.min(innerHeight - 2, Math.max(2, r.top + r.height / 2))
    const hit = document.elementFromPoint(x, y)
    if (!hit || !(el === hit || el.contains(hit))) continue
    const text = !!(el.isContentEditable || el.closest('[contenteditable=true]') || /^(INPUT|TEXTAREA)$/.test(el.tagName))
    let label = (el.getAttribute('aria-label') || el.title || (text ? el.getAttribute('placeholder') || '' : el.textContent) || '').trim().slice(0, 40)
    label = label.replace(/, Ann$/, '')                    // who else is on that page
    if (!text && (NOT.test(label) || NOT.test(el.title || '') || NOT.test(el.getAttribute('data-act') || ''))) continue
    if (/^(checkbox|radio)$/.test(el.type) && /offline/i.test(el.closest('label')?.textContent ?? '')) continue // it ends the sharing
    const key = `${el.tagName} ${text ? 'text' : ''} ${label}`, n = count.get(key) ?? 0
    count.set(key, n + 1)
    // in what lies over the page: a menu, a dialog
    const over = !!el.closest('[role=dialog],[role=menu],[role=listbox],dialog,.sp-menu,.sp-overlay,.sp-modal,.bkm,.ed-modal,.t-dlg')
    out.push({ key, n, text, over, x: r.left, y: r.top, w: r.width, h: r.height })
  }
  return out
}

/** Each app's list of commands: the keys that open it. */
const PALETTE = { spaces: 'ControlOrMeta+Shift+p', slides: 'ControlOrMeta+k', type: 'ControlOrMeta+Shift+p' }
/** Commands that leave the document, need a file, or are about sharing and settings. */
const NOT_RUN = /^(.*(save(?! as template)|export|import|encrypt|password|version|json|markdown|pdf|print|present|slideshow|speaker|language|about|split|to the side|image|picture|video|audio|word \(|word document|mail merge|compare|preferences|settings|powerpoint|compress|dark mode|as new space|bibtex|snapshot|palette|shortcuts|bento artifact)|sign…)/i
/** The names in that list, as the app itself gives them. */
export async function commandsOf(page, app) {
  await page.keyboard.press(PALETTE[app]); await page.waitForTimeout(500)
  const all = await page.evaluate(() => [...document.querySelectorAll('[role=option],[role=listbox] li')].map((e) => { const c = e.cloneNode(true); c.querySelectorAll('kbd,[class*=key],[class*=hint],[class*=sect],[class*=cat],[class*=group]').forEach((x) => x.remove()); return c.textContent.trim() }))
  await page.keyboard.press('Escape')
  return [...new Set(all)].filter((n) => n && !NOT_RUN.test(n))
}
const PASTES = [
  ['text/plain', 'one line'], ['text/plain', '# Head\n\n- one\n- two\n  - below\n\n> said\n\n1. first\n2. second\n\n```js\nlet a = 1\n```\n'], ['text/plain', 'Name\tDue\nAnn\t2026-12-28\nBen\t2027-01-04\n'],
  ['text/plain', '| a | b |\n|---|--:|\n| 1 | 2 |\n'], ['text/html', '<h2>Head</h2><p>with <b>bold</b>, <i>italic</i> and <a href="https://example.org/">a link</a></p><ul><li>one</li><li>two</li></ul>'],
  ['text/html', '<table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td><b>2</b></td></tr></table>'],
]

/** A seeded choice of what to do next, from what every window offers. */
export function chooser(seed) {
  let s = (seed * 7919 + 13) & 0x7fffffff
  const rnd = (n) => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return (s >>> 8) % n }
  return { rnd, pick: (l) => l[rnd(l.length)] }
}

const WORDS = ['word', 'two words', 'x', '# ', '- ', '[] ', '/', '> ', '12', '**b** ', 'a = 2', '3 + 4 =', '@', '#tag ', '2026-12-28', '| a | b |', '1. ', 'über & <b>']
const KEYS = ['Enter', 'Enter', 'Enter', 'Backspace', 'Backspace', 'Backspace', 'Delete', 'Tab', 'Shift+Tab', 'Escape', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Shift+ArrowDown', 'Shift+ArrowRight', 'Shift+End',
  'ControlOrMeta+b', 'ControlOrMeta+i', 'ControlOrMeta+a', 'ControlOrMeta+d', 'ControlOrMeta+Shift+ArrowUp', 'ControlOrMeta+Shift+ArrowDown', 'Alt+ArrowUp', 'Alt+ArrowDown', 'Space']

/** An act by the names of what it is done to, with the places where these stand now; null where a window does not offer them. */
export function aimed(act, lists) {
  const spots = (name) => { const l = lists.map((x) => x.find((t) => `${t.key}#${t.n}` === name)); return l.every(Boolean) && l.map((q) => ({ x: q.x + q.w * act.fx, y: q.y + q.h * act.fy })) }
  const at = act.on ? spots(act.on) : [], to = act.onto ? spots(act.onto) : []
  return at && to ? { ...act, at, to } : null
}
/** What to do, said once, so that every window does the same. `lists`: what each window offers. */
export const nextAct = (choose, lists, how) => aimed(chosen(choose, lists, how), lists)
function chosen({ rnd, pick }, lists, { undo = true, commands = [], turn = 0, last = '' } = {}) {
  const has = lists.slice(1).map((l) => new Map(l.map((t) => [`${t.key}#${t.n}`, t])))
  const near = (a, b) => Math.abs(a.w - b.w) < 2 && Math.abs(a.h - b.h) < 2
  const all = lists[0].filter((t) => has.every((m) => { const o = m.get(`${t.key}#${t.n}`); return o && near(o, t) }))
  const at = (t) => ({ on: `${t.key}#${t.n}`, fx, fy })
  // half of the time in the middle, otherwise anywhere in it (a line of text, a slide)
  const fx = rnd(2) ? 0.5 : (1 + rnd(8)) / 10, fy = rnd(2) ? 0.5 : (1 + rnd(8)) / 10
  const over = all.filter((t) => t.over), k = rnd(100)
  // something is open: go on in it, most of the time, or no dialog would ever be filled in
  // a command that asks for words (a comment, a template's name): say them, and send them off
  const ask = over.some((t) => t.text) ? rnd(10) : 9
  if (last === 'command' && ask < 8) { const w = pick(['word', 'two words', '12', 'über & <b>']); return { what: `type ${JSON.stringify(w)}`, do: 'type', text: w } }
  if (last === 'type' && ask < 7) { const w = pick(['Enter', 'Enter', 'ControlOrMeta+Enter']); return { what: `press ${w}`, do: 'key', key: w } }
  const on = over.length ? rnd(10) : 9
  if (on === 0) return { what: 'press Escape', do: 'key', key: 'Escape' }
  if (on < 6) { const t = pick(over); return { what: `click ${t.key}#${t.n}`, do: 'click', ...at(t) } }
  const texts = all.filter((t) => t.text), rest = all.filter((t) => !t.text)
  // each in its turn, so that every command is run
  if (k < 14 && commands.length) { const c = commands[turn % commands.length]; return { what: `command ${c}`, do: 'command', text: c } }
  if (k < 18) { const [type, text] = pick(PASTES); return { what: `paste ${type} ${JSON.stringify(text.slice(0, 24))}`, do: 'paste', type, text } }
  if (k < 44 && rest.length) { const t = pick(rest); return { what: `click ${t.key}#${t.n}`, do: 'click', ...at(t) } }
  if (k < 58 && texts.length) { const t = pick(texts); return { what: `click into ${t.key}#${t.n} at ${fx},${fy}`, do: 'click', ...at(t) } }
  if (k < 62 && all.length > 1) { const t = pick(all), u = pick(all); return { what: `drag ${t.key}#${t.n} to ${u.key}#${u.n}`, do: 'drag', ...at(t), onto: at(u).on } }
  if (k < 64 && all.length) { const t = pick(all); return { what: `right click ${t.key}#${t.n}`, do: 'menu', ...at(t) } }
  if (k < 77) { const w = pick(WORDS); return { what: `type ${JSON.stringify(w)}`, do: 'type', text: w } }
  if (k < 91 || !undo) { const w = pick(KEYS); return { what: `press ${w}`, do: 'key', key: w } }
  if (k < 97) return { what: 'undo', do: 'key', key: 'ControlOrMeta+z' }
  return { what: 'redo', do: 'key', key: 'ControlOrMeta+Shift+z' }
}

export async function perform(page, act, i, app) {
  const at = act.at?.[i], to = act.to?.[i]
  if (act.do === 'click') await page.mouse.click(at.x, at.y)
  else if (act.do === 'menu') await page.mouse.click(at.x, at.y, { button: 'right' })
  else if (act.do === 'drag') { await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.move((at.x + to.x) / 2, (at.y + to.y) / 2, { steps: 3 }); await page.mouse.move(to.x, to.y, { steps: 3 }); await page.mouse.up() }
  else if (act.do === 'type') {
    // a space presses the item a menu stands on, and the cursor comes back a frame later: what is typed within that frame is
    // lost, one letter or two, with a session or without. No hand is that fast
    for (const part of act.text.split(/(?<= )/)) { await page.keyboard.type(part); if (part.endsWith(' ')) await page.waitForTimeout(80) }
  }
  else if (act.do === 'command') {
    await page.keyboard.press('Escape'); await page.keyboard.press(PALETTE[app]); await page.waitForTimeout(150)
    // (where the list did not open, the name would be typed into the document: in every window or in none)
    if (await page.evaluate(() => document.activeElement?.getAttribute('role') === 'combobox')) { await page.keyboard.insertText(act.text); await page.waitForTimeout(150); await page.keyboard.press('Enter'); await page.waitForTimeout(200) }
  } else if (act.do === 'paste') {
    await page.evaluate(([type, text]) => { const d = new DataTransfer(); d.setData(type, text); if (type !== 'text/plain') d.setData('text/plain', text.replace(/<[^>]+>/g, ' ')); (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })) }, [act.type, act.text])
  } else await page.keyboard.press(act.key)
}

export const NEVER = NOT.source

/** In the page: the document without what belongs to sharing or to the clock, new ids by the order they come in. */
export const readDoc = ({ known, turns }) => {
  const old = new Set(known), names = new Map()
  const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v)
  const { collab, modified, ...rest } = structuredClone(window.bento.doc)
  // meant so (docclass.ts): each copy keeps its own record of these
  if (turns) for (const k of ['trail', 'revisions']) delete rest[k]
  // meant so (spaces/src/trashui.ts): who deleted a page is kept only where there are others
  for (const p of rest.pages ?? []) if (p.trashed) delete p.trashed.by
  // an empty list of files: after "Use template" in slides the others keep one, who did it has none
  if (turns && rest.assets && !Object.keys(rest.assets).length) delete rest.assets
  const text = JSON.stringify(sorted(rest))
    .replace(/toc-[0-9a-z]{4,8}(?![0-9a-z])|[A-Za-z]+-(?:[0-9a-f]{8}|[0-9a-z]{7,9}-[0-9a-z]{4,9})(?![0-9a-z])/g, (id) => { if (old.has(id)) return id; if (!names.has(id)) names.set(id, `new${names.size}`); return names.get(id) })
    .replace(/file:[^"<]*?(?=same\.bento\.html)/g, '')
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'TIME').replace(/\b1[789]\d{11}\b/g, '0')
  // once more: where ids are the names (type's footnotes), they stood in the order of the random ones
  return JSON.stringify(sorted(JSON.parse(text)))
}

/** In the page: where the keyboard and the selection are. Two screens on which these differ do not get "the same act". */
export const readHands = () => {
  const a = document.activeElement, s = getSelection(), name = (e) => (e ? `${e.tagName}.${(e.getAttribute('aria-label') || e.title || e.textContent || '').trim().slice(0, 40)}` : '')
  return JSON.stringify([name(a), a && 'selectionStart' in a ? [a.selectionStart, a.selectionEnd] : 0, s?.toString() ?? '', s?.anchorOffset ?? 0, s?.focusOffset ?? 0, name(s?.anchorNode?.parentElement),
    [...document.querySelectorAll('[aria-selected=true],[aria-current],[aria-pressed=true],[aria-expanded=true],.selected,.active,[role=menu],[role=dialog],dialog[open]')].filter((e) => e.getClientRects().length).map(name)]).replace(/, Ann/g, '')
}
