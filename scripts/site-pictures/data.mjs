// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The numbers of Vesper, an invented night-train operator: one set for all three documents.
// Vesper, an invented night-train operator. One set of numbers for the deck, the space and the workbook.
export const LINES = [
  { id: 'N1', from: 'Copenhagen', to: 'Basel', berths: 284, fare: 96, occ: [.86, .81, .88, .84], last: [.74, .66, .71, .69] },
  { id: 'N2', from: 'Amsterdam', to: 'Vienna', berths: 312, fare: 104, occ: [.91, .83, .87, .85], last: [.80, .72, .75, .70] },
  { id: 'N3', from: 'Paris', to: 'Venice', berths: 268, fare: 128, occ: [.93, .84, .92, .89], last: [.81, .70, .78, .77] },
  { id: 'N4', from: 'Berlin', to: 'Milan', berths: 296, fare: 99, occ: [.82, .76, .85, .80], last: [.69, .61, .70, .66] },
  { id: 'N5', from: 'Stockholm', to: 'Hamburg', berths: 240, fare: 88, occ: [.72, .68, .77, .79], last: [0, 0, 0, 0] },
]
export const MONTHS = [['Dec', '2027-12-12', 20], ['Jan', '2028-01-01', 31], ['Feb', '2028-02-01', 29], ['Mar', '2028-03-01', 31]]
export const ROWS = MONTHS.flatMap(([m, d, nights], i) => LINES.map((l) => ({ line: l.id, route: `${l.from} – ${l.to}`, month: d, m, nights, berths: nights * l.berths, sold: Math.round(nights * l.berths * l.occ[i]), last: Math.round(nights * l.berths * l.last[i]), fare: l.fare, status: l.id === 'N5' ? 'New' : l.occ[i] >= .9 ? 'Nearly full' : l.occ[i] >= .8 ? 'On plan' : 'Watch' })))
const sum = (f) => ROWS.reduce((a, r) => a + f(r), 0)
export const T = { sold: sum((r) => r.sold), berths: sum((r) => r.berths), last: sum((r) => r.last), revenue: sum((r) => r.sold * r.fare) }
T.occ = T.sold / T.berths
export const byMonth = MONTHS.map(([m]) => ({ m, sold: ROWS.filter((r) => r.m === m).reduce((a, r) => a + r.sold, 0), last: ROWS.filter((r) => r.m === m).reduce((a, r) => a + r.last, 0) }))
if (process.argv[1]?.endsWith('data.mjs')) console.log(T, byMonth)
