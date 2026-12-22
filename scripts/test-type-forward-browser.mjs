#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/type forward compatibility, in the real editor.
//   node scripts/test-type-forward-browser.mjs   (needs type/dist-single built)
//
// The node rig (test-type-forward.ts) proves the READERS keep a later build's
// keys and values. This one proves the EDITOR does not undo that:
//   · typing in a paragraph keeps a later build's key on its bold run and
//     MOVES a mark of a type this build does not draw, instead of dropping it;
//   · the properties panel shows a picture width it does not understand as the
//     effective full width (not "32000 %"), and shows a caption kind / picture
//     alignment it does not offer as a disabled "(set by a newer version)"
//     choice — and an unrelated edit in the panel writes neither.

import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const file = fileURLToPath(new URL('../type/dist-single/Bento_Type.bento.html', import.meta.url));
let checks = 0, failures = 0;
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
if (!existsSync(file)) { ok(false, 'type/dist-single/Bento_Type.bento.html exists (npm run build:single)'); process.exit(1); }

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1700, height: 1000 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.goto('file://' + file);
await page.waitForFunction(() => window.bento?.doc);

await page.evaluate(() => {
  const d = JSON.parse(bento.serialize());
  d.body = [
    { id: 'p1', kind: 'para', text: 'Payment is due within 30 days.',
      marks: [{ t: 'b', from: 0, to: 7, weight: 650 }, { t: 'highlight', from: 8, to: 10, color: 'yellow' }] },
    { id: 'cap1', kind: 'caption', text: 'Fees', caption: { kind: 'equation', numbering: 'roman' } },
    { id: 'im1', kind: 'image', text: '', image: { src: 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2240%22 height=%2220%22/%3E', w: 320, align: 'wrap', crop: [0, 0, 1, 1] } },
    { id: 'p2', kind: 'para', text: 'End.' },
  ];
  bento.loadDoc(JSON.stringify(d));
  document.querySelector('.t-main')?.classList.remove('t-props-off');
});
await page.waitForTimeout(300);

// ── typing in the paragraph
const p1 = await page.$('[data-id="p1"]');
const r1 = await p1.boundingBox();
await page.mouse.click(r1.x + 3, r1.y + r1.height / 2);
await page.keyboard.press('Home');
await page.keyboard.type('X');
await page.waitForTimeout(400);
const after = await page.evaluate(() => bento.doc.body.find(b => b.id === 'p1'));
ok(after.text === 'XPayment is due within 30 days.', `the keystroke landed (${JSON.stringify(after.text)})`);
const bold = after.marks?.find(m => m.t === 'b');
ok(bold?.weight === 650, 'the bold run keeps the later build\'s key across the edit');
const hl = after.marks?.find(m => m.t === 'highlight');
ok(hl && hl.from === 9 && hl.to === 11 && hl.color === 'yellow', `a mark type this build does not draw moved with the text (${JSON.stringify(hl)})`);

// ── caption: unknown kind shown, not rewritten
const cap = await page.$('[data-id="cap1"]');
const rc = await cap.boundingBox();
await page.mouse.click(rc.x + rc.width - 4, rc.y + rc.height / 2);
await page.waitForTimeout(300);
const capSel = await page.evaluate(() => {
  const host = document.getElementById('propsPanel');
  const s = [...(host?.querySelectorAll('select') ?? [])].find(x => [...x.options].some(o => o.value === 'figure'));
  if (!s) return null;
  const o = s.options[s.selectedIndex];
  return { value: s.value, label: o?.textContent, disabled: o?.disabled };
});
ok(capSel && capSel.value === 'equation' && capSel.disabled === true,
   `the caption kind select shows the kept kind as a disabled choice (${JSON.stringify(capSel)})`);
await page.keyboard.type('!');
await page.waitForTimeout(400);
const capAfter = await page.evaluate(() => bento.doc.body.find(b => b.id === 'cap1').caption);
ok(capAfter.kind === 'equation' && capAfter.numbering === 'roman', `an edit to the caption keeps its kind and keys (${JSON.stringify(capAfter)})`);

// ── picture: effective width, unknown alignment, unrelated edit writes neither
// a picture is an atom: put the model caret on it, as the editor does when it is chosen
await page.evaluate(() => { bento.editor.setCaret({ id: 'im1', at: 0 }); document.dispatchEvent(new Event('selectionchange')); });
await page.waitForTimeout(400);
const pic = await page.evaluate(() => {
  const host = document.getElementById('propsPanel');
  const num = [...(host?.querySelectorAll('input[type="number"]') ?? [])].find(i => i.placeholder === '100');
  const s = [...(host?.querySelectorAll('select') ?? [])].find(x => [...x.options].some(o => o.value === 'center'));
  const o = s?.options[s.selectedIndex];
  return { width: num?.value ?? null, placeholder: num?.placeholder ?? null,
           align: s ? { value: s.value, disabled: o?.disabled, label: o?.textContent } : null };
});
ok(pic.width === '' && pic.placeholder === '100', `the width field shows the effective full width, not 32000 (${JSON.stringify(pic)})`);
ok(pic.align?.value === 'wrap' && pic.align.disabled === true, 'the alignment select shows the kept alignment as a disabled choice');
// an unrelated edit in the same panel: the alt text
const altOk = await page.evaluate(() => {
  const host = document.getElementById('propsPanel');
  const alt = [...(host?.querySelectorAll('input') ?? [])].find(i => i.type !== 'number' && i.classList.contains('t-field-wide'));
  if (!alt) return false;
  alt.value = 'Logo';
  alt.dispatchEvent(new Event('input', { bubbles: true }));
  alt.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
});
await page.waitForTimeout(300);
const im = await page.evaluate(() => bento.doc.body.find(b => b.id === 'im1').image);
ok(altOk && im.alt === 'Logo', `the unrelated edit (alt text) was applied (${JSON.stringify(im.alt)})`);
ok(im.w === 320 && im.align === 'wrap' && JSON.stringify(im.crop) === '[0,0,1,1]',
   `and the kept width, alignment and keys are untouched (${JSON.stringify(im)})`);

ok(errors.length === 0, `no page errors (${errors.join(' | ')})`);
await browser.close();
console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
