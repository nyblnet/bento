// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The drawing a fresh file opens with.
//
// It has to demonstrate the app HONESTLY (docs/PLATFORM.md §10): everything on
// it was made with tools the reader has, and each note says how. A flowchart
// inside a frame shows shapes, labels and glued connectors of all three
// routes; the notes beside it show the whiteboard half.
//
// Ids are fixed words, not random: the starter is the same drawing for
// everyone, and a rig can name its shapes.

import { emptyDoc, type DrawDoc, type Item } from './model.ts'

export function starterDoc(): DrawDoc {
  const doc = emptyDoc('Welcome to bento/draw')
  const shapes: Item[] = [
    { id: 'frame', kind: 'frame', x: 40, y: 56, w: 760, h: 520, text: 'Order flow' },
    { id: 'start', kind: 'terminator', x: 96, y: 96, w: 152, h: 56, text: 'Order placed' },
    { id: 'check', kind: 'process', x: 96, y: 192, w: 152, h: 72, text: 'Validate cart' },
    { id: 'stock', kind: 'decision', x: 96, y: 312, w: 152, h: 104, text: 'In stock?' },
    { id: 'pay', kind: 'process', x: 344, y: 328, w: 152, h: 72, text: 'Charge card' },
    { id: 'receipt', kind: 'document', x: 592, y: 320, w: 152, h: 88, text: 'Send receipt' },
    { id: 'orders', kind: 'database', x: 368, y: 112, w: 104, h: 120, text: 'Orders' },
    { id: 'sorry', kind: 'process', x: 96, y: 488, w: 152, h: 64, text: 'Offer a back-order', fill: '#FDECEA', stroke: '#C0392B' },
    { id: 'done', kind: 'terminator', x: 592, y: 176, w: 152, h: 56, text: 'Done' },
    { id: 'e1', kind: 'edge', from: { el: 'start', x: 172, y: 152 }, to: { el: 'check', x: 172, y: 192 } },
    { id: 'e2', kind: 'edge', from: { el: 'check', x: 172, y: 264 }, to: { el: 'stock', x: 172, y: 312 } },
    { id: 'e3', kind: 'edge', from: { el: 'stock', side: 'right', x: 248, y: 364 }, to: { el: 'pay', side: 'left', x: 344, y: 364 }, text: 'yes' },
    { id: 'e4', kind: 'edge', from: { el: 'stock', side: 'bottom', x: 172, y: 416 }, to: { el: 'sorry', side: 'top', x: 172, y: 488 }, text: 'no' },
    { id: 'e5', kind: 'edge', from: { el: 'pay', side: 'right', x: 496, y: 364 }, to: { el: 'receipt', side: 'left', x: 592, y: 364 } },
    { id: 'e6', kind: 'edge', from: { el: 'receipt', side: 'top', x: 668, y: 320 }, to: { el: 'done', side: 'bottom', x: 668, y: 232 } },
    { id: 'e7', kind: 'edge', route: 'curve', dash: 'dashed', from: { el: 'pay', side: 'top', x: 420, y: 328 }, to: { el: 'orders', side: 'bottom', x: 420, y: 232 }, text: 'save' },
    { id: 'n1', kind: 'sticky', x: 848, y: 72, w: 176, h: 176, text: 'Double-click empty paper for a note. Paste a list and every line becomes one.' },
    { id: 'n2', kind: 'sticky', x: 1048, y: 72, w: 176, h: 176, fill: '#B5D8FF', text: 'Hover a shape and pull a blue dot to connect it. Move the shape: the line follows.' },
    { id: 'n3', kind: 'sticky', x: 848, y: 272, w: 176, h: 176, fill: '#BFE8B2', text: 'This file is the drawing, the viewer and the editor. Save it, send it, open it anywhere.' },
    { id: 'n4', kind: 'sticky', x: 1048, y: 272, w: 176, h: 176, fill: '#FFC2D9', text: 'The paper has no edge. Scroll to pan, pinch or hold Ctrl to zoom, press 1 to see it all.' },
    { id: 'title', kind: 'text', x: 848, y: 480, w: 376, h: 64, size: 22, bold: true, text: 'Diagrams and a whiteboard, in one file' },
  ]
  doc.pages[0].name = 'Welcome'
  doc.pages[0].shapes = shapes
  return doc
}
