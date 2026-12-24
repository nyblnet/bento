// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The drawing a fresh file opens with: a short tour of what is real.
//
// It has to demonstrate the app HONESTLY (docs/PLATFORM.md §10): everything on
// it was made with tools the reader has, and each note says how. A flowchart
// inside a frame shows shapes, labels and glued connectors of all three
// routes; the four notes beside it are the tour: notes and templates,
// connectors that follow, the file itself (save and password), and getting
// around (pan, zoom, pages). Nothing here may promise a feature this build
// does not have.
//
// Its words are the reader's: each goes through t() when the drawing is made,
// and from then on they are the drawing's, like the words of a template.
//
// Ids are fixed words, not random: the starter is the same drawing for
// everyone, and a rig can name its shapes. The rigs count its 14 shapes and
// 21 items, and name them (test-draw-boot-browser.mjs STARTER).

import { emptyDoc, type DrawDoc, type Item } from './model.ts'
import { t } from './i18n.ts'

export function starterDoc(): DrawDoc {
  const doc = emptyDoc(t('Welcome to bento/draw'))
  const shapes: Item[] = [
    { id: 'frame', kind: 'frame', x: 40, y: 56, w: 760, h: 520, text: t('Order flow') },
    { id: 'start', kind: 'terminator', x: 96, y: 96, w: 152, h: 56, text: t('Order placed') },
    { id: 'check', kind: 'process', x: 96, y: 192, w: 152, h: 72, text: t('Validate cart') },
    { id: 'stock', kind: 'decision', x: 96, y: 312, w: 152, h: 104, text: t('In stock?') },
    { id: 'pay', kind: 'process', x: 344, y: 328, w: 152, h: 72, text: t('Charge card') },
    { id: 'receipt', kind: 'document', x: 592, y: 320, w: 152, h: 88, text: t('Send receipt') },
    { id: 'orders', kind: 'database', x: 368, y: 112, w: 104, h: 120, text: t('Orders') },
    { id: 'sorry', kind: 'process', x: 96, y: 488, w: 152, h: 64, text: t('Offer a back-order'), fill: '#FDECEA', stroke: '#C0392B' },
    { id: 'done', kind: 'terminator', x: 592, y: 176, w: 152, h: 56, text: t('Done') },
    { id: 'e1', kind: 'edge', from: { el: 'start', x: 172, y: 152 }, to: { el: 'check', x: 172, y: 192 } },
    { id: 'e2', kind: 'edge', from: { el: 'check', x: 172, y: 264 }, to: { el: 'stock', x: 172, y: 312 } },
    { id: 'e3', kind: 'edge', from: { el: 'stock', side: 'right', x: 248, y: 364 }, to: { el: 'pay', side: 'left', x: 344, y: 364 }, text: t('yes') },
    { id: 'e4', kind: 'edge', from: { el: 'stock', side: 'bottom', x: 172, y: 416 }, to: { el: 'sorry', side: 'top', x: 172, y: 488 }, text: t('no') },
    { id: 'e5', kind: 'edge', from: { el: 'pay', side: 'right', x: 496, y: 364 }, to: { el: 'receipt', side: 'left', x: 592, y: 364 } },
    { id: 'e6', kind: 'edge', from: { el: 'receipt', side: 'top', x: 668, y: 320 }, to: { el: 'done', side: 'bottom', x: 668, y: 232 } },
    { id: 'e7', kind: 'edge', route: 'curve', dash: 'dashed', from: { el: 'pay', side: 'top', x: 420, y: 328 }, to: { el: 'orders', side: 'bottom', x: 420, y: 232 }, text: t('save') },
    { id: 'n1', kind: 'sticky', x: 848, y: 72, w: 176, h: 176, text: t('Double-click the paper for a sticky note. Paste a list: one note per line. More › Templates… has ready-made boards.') },
    { id: 'n2', kind: 'sticky', x: 1048, y: 72, w: 176, h: 176, fill: '#B5D8FF', text: t('Hover a shape and pull a blue dot to connect it. Move the shape: the line follows.') },
    { id: 'n3', kind: 'sticky', x: 848, y: 272, w: 176, h: 176, fill: '#BFE8B2', text: t('This file is the drawing, the viewer and the editor. Save keeps it all inside; a password can lock it.') },
    { id: 'n4', kind: 'sticky', x: 1048, y: 272, w: 176, h: 176, fill: '#FFC2D9', text: t('The paper has no edge. Scroll to pan, pinch or hold Ctrl to zoom, press 1 to see it all. Pages are the tabs below.') },
    { id: 'title', kind: 'text', x: 848, y: 480, w: 376, h: 64, size: 22, bold: true, text: t('Diagrams and a whiteboard, in one file') },
  ]
  doc.pages[0].name = t('Welcome')
  doc.pages[0].shapes = shapes
  return doc
}
