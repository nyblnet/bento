// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The drawings whose connectors are held to exact points (rule set 2 of
// bento/draw's router). test-draw-router.ts routes them in node, and section P
// of test-draw-editor-browser.mjs in Chromium and WebKit, against the same
// answers (draw-golden-routes.json).
//
//   node scripts/test-draw-router.ts --write-golden
//
// writes the answers. Until bento/draw's first release that is how a rule is
// changed; LOOK at what it draws before keeping it. After that release these
// answers never change: a new rule is rule set 3.

const box = (id, x, y, w = 120, h = 80, more = {}) => ({ id, kind: 'rect', x, y, w, h, ...more })
const edge = (id, from, to, more = {}) => ({ id, kind: 'edge', from: typeof from === 'string' ? { el: from } : from, to: typeof to === 'string' ? { el: to } : to, ...more })
const pair = (more = {}) => [box('a', 0, 0), box('b', 600, 0, 120, 80, more)]

/** 60 shapes in the way: past MAX_NEAR, so the plain line is drawn. */
const crowd = Array.from({ length: 60 }, (_, i) => box(`c${i}`, 180 + (i % 10) * 38, -110 + Math.floor(i / 10) * 45, 28, 30))
/** A wall with no way round it inside the area looked at. */
const wall = [box('w', 300, -5000, 80, 10_000)]
/** Staggered walls: a way through exists, and takes turns to find. */
const maze = Array.from({ length: 6 }, (_, i) => box(`m${i}`, 170 + i * 68, i % 2 ? -60 : -220, 24, 260))

/** A way through exists, and takes more than MAX_STEPS to find. */
const deep = [[128,-150,39,264],[419,-67,18,180],[614,139,22,151],[565,166,12,241],[116,-68,38,248],[648,-229,15,70],[601,-94,30,242],[331,195,15,46],[628,61,27,42],[237,-60,18,192],[132,-225,29,239],[181,-146,12,217],[451,226,26,141],[620,139,27,151],[136,274,26,124],[87,0,17,207],[496,-58,24,119],[382,-206,16,76],[488,141,13,207],[338,52,30,97]]
  .map(([x, y, w, h], i) => box(`d${i}`, x, y, w, h))

/** @type {Array<{ name: string, shapes: any[] }>} */
export const GOLDEN = [
  { name: 'nothing in the way', shapes: [...pair(), edge('e', 'a', 'b')] },
  { name: 'one shape in the way', shapes: [...pair(), box('x', 300, -60, 100, 200), edge('e', 'a', 'b')] },
  { name: 'one shape, off centre', shapes: [...pair(), box('x', 300, -150, 100, 220), edge('e', 'a', 'b')] },
  { name: 'two shapes one after the other', shapes: [...pair(), box('x', 220, -80, 80, 160), box('y', 420, 0, 80, 200), edge('e', 'a', 'b')] },
  { name: 'between two shapes', shapes: [...pair(), box('x', 280, -120, 120, 110), box('y', 280, 60, 120, 110), edge('e', 'a', 'b')] },
  { name: 'up and over, sides pinned', shapes: [box('a', 0, 0), box('b', 300, 300), box('x', 140, 130, 260, 90), edge('e', { el: 'a', side: 'bottom' }, { el: 'b', side: 'top' })] },
  { name: 'a pinned point', shapes: [...pair(), box('x', 300, -60, 100, 200), edge('e', { el: 'a', at: [0.25, 1] }, { el: 'b', at: [0.5, 0.2] })] },
  { name: 'a free end', shapes: [box('a', 0, 0), box('x', 220, -40, 100, 160), edge('e', 'a', { x: 500, y: 40 })] },
  { name: 'both ends turned', shapes: [box('a', 0, 0, 160, 80, { rot: 30 }), box('b', 500, 200, 160, 80, { rot: -50 }), edge('e', 'a', 'b'), edge('f', { el: 'a', side: 'right' }, { el: 'b', side: 'left' })] },
  { name: 'turned by odd angles, each style', shapes: [box('a', 0, 0, 160, 60, { rot: 222.5 }), box('b', 500, 260, 60, 160, { rot: 45 }),
    edge('e', 'a', 'b'), edge('f', 'a', 'b', { route: 'straight' }), edge('g', { el: 'a', side: 'top' }, { el: 'b', at: [1, 0.3] }, { route: 'curve' })] },
  { name: 'a quarter turn', shapes: [box('a', 0, 0, 160, 60, { rot: 90 }), box('b', 400, 0, 160, 60, { rot: 270 }), edge('e', { el: 'a', side: 'top' }, { el: 'b', side: 'top' })] },
  { name: 'a turned shape in the way', shapes: [...pair(), box('x', 260, 0, 200, 60, { rot: 60 }), edge('e', 'a', 'b')] },
  { name: 'a waypoint with nothing in the way', shapes: [...pair(), edge('e', 'a', 'b', { pts: [300, 300] })] },
  { name: 'waypoints, and shapes between them', shapes: [...pair(), box('x', 150, 110, 100, 90), box('y', 420, 160, 120, 100), edge('e', 'a', 'b', { pts: [320, 160, 320, 300, 620, 240] })] },
  { name: 'a waypoint inside a shape', shapes: [...pair(), box('x', 260, 100, 160, 120), edge('e', 'a', 'b', { pts: [340, 160] })] },
  { name: 'shapes that overlap in the way', shapes: [...pair(), box('x', 260, -60, 120, 120), box('y', 320, 0, 120, 140), edge('e', 'a', 'b')] },
  { name: 'ends that overlap', shapes: [box('a', 0, 0), box('b', 80, 50), box('x', 180, 20, 60, 60), edge('e', 'a', 'b')] },
  { name: 'an end inside another shape', shapes: [box('room', -60, -60, 300, 220), box('a', 0, 0), box('b', 600, 0), box('x', 360, -40, 100, 160), edge('e', 'a', 'b')] },
  { name: 'both ends inside a frame and a shape', shapes: [box('f', -100, -100, 900, 300, { kind: 'frame' }), box('room', -80, -80, 860, 260), ...pair(), box('x', 300, -20, 100, 120), edge('e', 'a', 'b')] },
  { name: 'free text is not in the way', shapes: [...pair(), box('t', 300, 0, 120, 80, { kind: 'text', text: 'words' }), edge('e', 'a', 'b')] },
  { name: 'straight and curve go where they point', shapes: [...pair(), box('x', 300, -60, 100, 200), edge('e', 'a', 'b', { route: 'straight' }), edge('f', 'a', 'b', { route: 'curve' })] },
  { name: 'from a shape to itself', shapes: [box('a', 0, 0), box('x', 130, 20, 60, 60), edge('e', 'a', 'a')] },
  { name: 'a neighbour closer than a whole stub', shapes: [box('a', 0, 0), box('x', 132, -40, 100, 160), box('b', 500, 0), edge('e', 'a', 'b')] },
  { name: 'a neighbour that touches', shapes: [box('a', 0, 0), box('x', 120, -40, 100, 160), box('b', 500, 0), edge('e', 'a', 'b')] },
  { name: 'neighbours at both ends, one turned', shapes: [box('a', 0, 0), box('x', 130, -30, 60, 130), box('y', 420, -30, 60, 130), box('b', 500, 0, 120, 80, { rot: 8 }), edge('e', 'a', 'b')] },
  { name: 'a shape to itself, turned', shapes: [box('a', 0, 0, 120, 80, { rot: 40 }), edge('e', 'a', 'a')] },
  { name: 'staggered walls', shapes: [...pair(), ...maze, edge('e', 'a', 'b')] },
  { name: 'fallback: no way round', shapes: [...pair(), ...wall, edge('e', 'a', 'b')] },
  { name: 'fallback: too many shapes', shapes: [...pair(), ...crowd, edge('e', 'a', 'b')] },
  { name: 'fallback: out of steps', shapes: [box('a', 0, 0, 60, 40), box('b', 700, 60, 60, 40), ...deep, edge('e', 'a', 'b')] },
  { name: 'fallback for one stretch only', shapes: [...pair(), ...wall, box('x', 140, 150, 60, 100), edge('e', 'a', 'b', { pts: [250, 200] })] },
  { name: 'new shapes, met and gone around', shapes: [box('a', 0, 0, 170, 110, { kind: 'cloud' }), box('b', 620, 0, 130, 124, { kind: 'star' }), box('x', 340, -20, 112, 180, { kind: 'server' }),
    box('n', 300, 320, 160, 100, { kind: 'node', rot: 20 }), box('p', 0, 320, 90, 140, { kind: 'actor' }),
    edge('e', 'a', 'b'), edge('f', { el: 'a', side: 'bottom' }, { el: 'n', side: 'left' }), edge('g', { el: 'p', side: 'right' }, 'n'), edge('h', 'n', 'b')] },
  { name: 'far from the origin, not on whole px', shapes: [box('a', -99999.37, 88888.11), box('b', -99399.12, 88921.49, 121.3, 77.7, { rot: 12.34 }), box('x', -99699.9, 88830.05, 99.95, 210.6), edge('e', 'a', 'b')] },
]
