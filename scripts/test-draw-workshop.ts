// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw workshop rig.  node scripts/test-draw-workshop.ts
//
// draw/src/workshop.ts and votes.ts: dot votes, the facilitator's timer and
// clustering stickies by colour. `votes` is a key in the FILE, so what a
// hostile file can put there, and what a vote writes back, is held here:
//
//   1. VOTES ARE READ, NEVER TRUSTED. Whatever `votes` holds, only plain ids
//      with whole counts from 1 to MAX_DOTS count; negative, zero, huge,
//      fractional, stringly-typed, prototype-named and wrongly-shaped values
//      do not. A file listing thousands of voters costs a bounded sum.
//   2. CASTING keeps to the budget (the fourth of three dots is refused),
//      takes back only the voter's own dots, writes ONLY the voter's own
//      entry (every other entry, even one this build cannot count, is kept as
//      the file has it), and clearing removes the key. The file is not rewritten on load.
//   3. THE TALLY is deterministic: most dots first, a tie in reading order,
//      shared ranks; the same whatever the array order.
//   4. THE TIMER: durations people type, the clock text, and the state
//      machine (pause, resume, add a minute, finish exactly once).
//   5. CLUSTERING is a golden layout: palette colours first, notes in reading
//      order, no two notes overlapping, each frame holding exactly its
//      colour; locked notes stay; shuffling the input changes nothing.
//   6. THE BADGE (svg.ts) writes numbers only, and an export leaves votes
//      out unless asked.

import { parseDoc, emptyDoc, frameMembers, isShape, duplicateItems, shapeBounds } from '../draw/src/model.ts';
import type { Page, Shape, Item } from '../draw/src/model.ts';
import {
  MAX_DOTS, MAX_VOTERS, cleanCount, votesOf, voteTotal, votesBy, castVote, retractVote, clearVotes, dotsUsed,
  hasVotes, tally, parseDuration, formatClock, TimerModel, MAX_TIMER_MS, planClusters, applyClusters, clusterable,
  fillKey, colourName, isVoterId, CLUSTER_GAP, obstaclesFor,
} from '../draw/src/workshop.ts';
import { voteBadge, shapeMarkup, pageSvg, estimate } from '../draw/src/svg.ts';
import { routeEdge } from '../draw/src/router.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const sticky = (id: string, x: number, y: number, extra: Record<string, unknown> = {}): Shape =>
  ({ id, kind: 'sticky', x, y, w: 160, h: 160, ...extra });
const pageOf = (shapes: Item[]): Page => ({ id: 'p-1', name: 'Page 1', shapes });

// ─────────────────────────────────────────────────────── 1. reading votes
console.log('\n1. votes are read, never trusted');
{
  const hostile = JSON.parse(`{"id":"s","kind":"sticky","x":0,"y":0,"w":10,"h":10,"votes":{
    "a":2,"b":-1,"c":0,"d":1.7,"e":1e300,"f":"3","g":null,"h":true,"i":[2],"j":{"n":1},
    "__proto__":5,"constructor":2,"prototype":3,"bad id!":3,"x\\"><script>":1,"":4,
    "${'k'.repeat(41)}":1,"ok_-9":1}}`);
  const v = votesOf(hostile);
  ok(eq([...v], [['a', 2], ['d', 1], ['e', MAX_DOTS], ['ok_-9', 1]]), `only plain ids with whole counts count, a huge one capped at ${MAX_DOTS} (${JSON.stringify([...v])})`);
  ok(voteTotal(hostile) === 2 + 1 + MAX_DOTS + 1, `the total is their sum (${voteTotal(hostile)})`);
  ok(({} as Record<string, unknown>).polluted === undefined && Object.getPrototypeOf(hostile.votes) === Object.prototype, 'reading never touches a prototype');
  for (const bad of [undefined, null, 3, 'votes', [1, 2], true]) {
    ok(votesOf({ votes: bad }).size === 0 && voteTotal({ votes: bad }) === 0, `votes = ${JSON.stringify(bad)} is no vote`);
  }
  ok(votesOf(null).size === 0 && votesOf('x').size === 0 && voteTotal(undefined) === 0, 'an item that is not an object has no votes');
  ok(eq([1.9, -3, 0, NaN, Infinity, '2', 21, 20].map(cleanCount), [1, 0, 0, 0, 0, 0, MAX_DOTS, 20]), 'cleanCount floors, drops and caps');
  ok(['v123', 'a-b_C'].every(isVoterId) && !['', '__proto__', 'a b', 'x'.repeat(41), 5, null].some(isVoterId), 'voter ids are short plain words, never a prototype name');

  const many: Record<string, number> = {};
  for (let i = 0; i < 5000; i++) many[`v${String(i).padStart(5, '0')}`] = 20;
  const t0 = performance.now();
  const total = voteTotal({ votes: many });
  const ms = performance.now() - t0;
  ok(total === MAX_VOTERS * 20, `a file listing 5,000 voters counts the first ${MAX_VOTERS} by id (${total}, ${ms.toFixed(1)} ms)`);
}

// ─────────────────────────────────────────────────────────── 2. casting
console.log('\n2. casting keeps to the budget');
{
  const page = pageOf([sticky('a', 0, 0), sticky('b', 200, 0), { id: 'e', kind: 'edge', from: { el: 'a' }, to: { el: 'b' } } as Item]);
  const r = [castVote(page, 'a', 'me', 3), castVote(page, 'a', 'me', 3), castVote(page, 'b', 'me', 3)];
  ok(eq(r, ['ok', 'ok', 'ok']), `three dots across two notes land (${r})`);
  ok(castVote(page, 'b', 'me', 3) === 'none-left' && dotsUsed(page, 'me') === 3, 'the fourth of three is refused, and nothing changes');
  ok(eq(page.shapes[0].votes, { me: 2 }) && eq(page.shapes[1].votes, { me: 1 }), `stored per voter (${JSON.stringify(page.shapes[0].votes)}, ${JSON.stringify(page.shapes[1].votes)})`);
  ok(castVote(page, 'a', 'you', 3) === 'ok' && votesBy(page.shapes[0], 'you') === 1 && voteTotal(page.shapes[0]) === 3, 'another voter has a budget of their own');
  ok(castVote(page, 'e', 'me', 9) === 'not-shape' && castVote(page, 'zz', 'me', 9) === 'not-shape' && !('votes' in page.shapes[2]), 'a connector, or an id not on the page, takes no vote');
  ok(castVote(page, 'a', '__proto__', 9) === 'bad-voter' && castVote(page, 'a', 'a b', 9) === 'bad-voter', 'a voter id that is not one is refused');
  ok(!retractVote(page, 'b', 'you') && retractVote(page, 'a', 'me') && eq(page.shapes[0].votes, { me: 1, you: 1 }), 'taking back touches only your own dots');
  ok(retractVote(page, 'b', 'me') && eq(page.shapes[1].votes, undefined) && !('votes' in page.shapes[1]), 'the last dot taken back removes the key');
  ok(castVote(page, 'b', 'half', 0.5) === 'ok' && castVote(page, 'b', 'half', 0.5) === 'none-left', 'a budget under one is one');
  ok(castVote(page, 'b', 'big', 1e9) === 'ok' && dotsUsed(page, 'big') === 1, `a budget over ${MAX_DOTS} is ${MAX_DOTS}`);

  // A vote writes ONLY the voter's own entry: every other entry stays exactly
  // as the file has it, even one this build does not count (a newer build's
  // id or count, or plain junk), so casting a dot never loses anyone else's
  // data. Keys come out sorted; a prototype-named key, which no build writes,
  // is the one thing left out.
  const dirty = pageOf([sticky('h', 0, 0, { votes: JSON.parse('{"__proto__":9,"them":2,"neg":-4,"str":"5","huge":1e9,"future@id":3,"obj":{"n":2}}') })]);
  castVote(dirty, 'h', 'me', 3);
  ok(JSON.stringify(dirty.shapes[0].votes) === JSON.stringify({ 'future@id': 3, huge: 1e9, me: 1, neg: -4, obj: { n: 2 }, str: '5', them: 2 }) && Object.getPrototypeOf(dirty.shapes[0].votes) === Object.prototype,
    `a vote writes only its own entry, sorted by id; every other entry is kept as it was (${JSON.stringify(dirty.shapes[0].votes)})`);
  ok(voteTotal(dirty.shapes[0]) === MAX_DOTS + 2 + 1, `what is kept still counts only as a vote can (${voteTotal(dirty.shapes[0])})`);
  ok(retractVote(dirty, 'h', 'me') && JSON.stringify(dirty.shapes[0].votes) === JSON.stringify({ 'future@id': 3, huge: 1e9, neg: -4, obj: { n: 2 }, str: '5', them: 2 }),
    'taking it back removes only that entry, and leaves the rest of the map');
  const lone = pageOf([sticky('l', 0, 0, { votes: { me: 40 } })]);
  ok(retractVote(lone, 'l', 'me') && eq(lone.shapes[0].votes, { me: 19 }), `an own entry over ${MAX_DOTS} counts as ${MAX_DOTS}, and one is taken from that`);
  // a voter whose id sorts past the first MAX_VOTERS still has every dot of theirs counted against their budget
  const crowd: Record<string, number> = {};
  for (let i = 0; i < MAX_VOTERS; i++) crowd[`a${String(i).padStart(4, '0')}`] = 1;
  const busy = pageOf([sticky('c', 0, 0, { votes: crowd }), sticky('d', 300, 0)]);
  const late = [castVote(busy, 'c', 'zz', 2), castVote(busy, 'c', 'zz', 2), castVote(busy, 'd', 'zz', 2)];
  ok(eq(late, ['ok', 'ok', 'none-left']) && dotsUsed(busy, 'zz') === 2 && Object.keys(busy.shapes[0].votes as object).length === MAX_VOTERS + 1,
    `a voter past the first ${MAX_VOTERS} on a note keeps to their budget (${late}), and no one's entry is dropped`);

  const dup = pageOf([sticky('d', 0, 0, { votes: { me: 2 }, fill: '#B5D8FF' })]);
  const [copy] = duplicateItems(dup, new Set(['d']), 10, 10);
  const c = dup.shapes.find((x) => x.id === copy)!;
  ok(!('votes' in c) && c.fill === '#B5D8FF' && eq(dup.shapes[0].votes, { me: 2 }), 'a duplicate (and so a paste) carries no votes: they were given to the original');

  ok(hasVotes(page) && clearVotes(page) && !hasVotes(page) && page.shapes.every((s) => !('votes' in s)) && !clearVotes(page), 'clearing removes every votes key, and says when there was none');

  // the file is not rewritten on load: unknown or hostile votes come back as they were
  const doc = emptyDoc();
  const raw = { a: 2, '__proto__': 3, neg: -1, s: 'x' };
  doc.pages[0].shapes.push(sticky('n', 0, 0, { votes: raw }));
  const text = JSON.stringify(doc);
  const back = parseDoc(text);
  ok(back.ok && JSON.stringify(back.doc) === text, 'parseDoc keeps a votes map byte for byte, hostile values and all');
}

// ──────────────────────────────────────────────────────────── 3. tally
console.log('\n3. the tally is deterministic');
{
  const shapes: Item[] = [
    sticky('low', 0, 400, { votes: { a: 1 } }),
    sticky('tieR', 400, 0, { votes: { a: 2, b: 1 } }),
    sticky('tieL', 0, 10, { votes: { c: 3 } }),
    sticky('top', 900, 900, { votes: { a: 4, b: 2 } }),
    sticky('none', 0, 0),
    sticky('junk', 0, 0, { votes: { a: -2, b: 'x' } }),
  ];
  const want = [
    { id: 'top', rank: 1, total: 6, mine: 4 },
    { id: 'tieL', rank: 2, total: 3, mine: 0 },
    { id: 'tieR', rank: 2, total: 3, mine: 2 },
    { id: 'low', rank: 4, total: 1, mine: 1 },
  ];
  const got = tally(pageOf(shapes), 'a');
  ok(eq(got, want), `most first, a tie in reading order, shared ranks (${JSON.stringify(got.map((r) => `${r.rank}:${r.id}:${r.total}`))})`);
  let same = true;
  for (let k = 0; k < 20; k++) {
    const shuffled = [...shapes].sort((x, y) => ((x.id.charCodeAt(k % x.id.length) * 31 + k) % 7) - ((y.id.charCodeAt(k % y.id.length) * 31 + k) % 7));
    if (!eq(tally(pageOf(shuffled), 'a'), want)) same = false;
  }
  ok(same, 'any array order gives the same ranking');
  ok(tally(pageOf([sticky('x', 0, 0)])).length === 0, 'a page without votes has no rows');
}

// ──────────────────────────────────────────────────────────── 4. timer
console.log('\n4. the timer');
{
  const cases: Array<[unknown, number | null]> = [
    ['5', 300000], ['1', 60000], [' 10 ', 600000], ['1.5', 90000], ['1,5', 90000], ['2:30', 150000], ['0:45', 45000],
    ['1:00:00', 3600000], ['180', MAX_TIMER_MS], ['3:00:00', MAX_TIMER_MS],
    ['0', null], ['0:00', null], ['-5', null], ['181', null], ['3:00:01', null], ['2:60', null], ['1:60:00', null],
    ['', null], ['abc', null], ['5m', null], ['1e3', null], ['Infinity', null], ['NaN', null], [5, null], [null, null],
    ['99999999999999', null], ['0.001', null],
  ];
  const bad = cases.filter(([inp, out]) => parseDuration(inp) !== out);
  ok(!bad.length, `parseDuration reads minutes, m:ss and h:mm:ss, and refuses the rest (${bad.map(([i]) => JSON.stringify(i)).join(', ') || 'all as expected'})`);
  const clocks: Array<[number, string]> = [[0, '0:00'], [1, '0:01'], [999, '0:01'], [1000, '0:01'], [1001, '0:02'], [59000, '0:59'], [60000, '1:00'], [305000, '5:05'], [3599000, '59:59'], [3600000, '1:00:00'], [3723000, '1:02:03'], [-5, '0:00'], [NaN, '0:00']];
  const badC = clocks.filter(([ms, s]) => formatClock(ms) !== s);
  ok(!badC.length, `formatClock rounds up to whole seconds (${badC.map(([ms]) => `${ms}→${formatClock(ms)}`).join(', ') || 'all as expected'})`);

  const tm = new TimerModel();
  tm.start(60000, 1000);
  ok(tm.state === 'running' && tm.remaining(31000) === 30000, 'started, it counts down from the clock it is given');
  tm.pause(31000);
  ok(tm.state === 'paused' && tm.remaining(99999) === 30000, 'paused, time stands still');
  tm.resume(100000);
  ok(tm.remaining(110000) === 20000, 'resumed, it counts from where it stopped');
  tm.add(60000, 110000);
  ok(tm.remaining(110000) === 80000 && tm.total === 120000, 'a minute added is a minute more');
  ok(!tm.tick(189999) && tm.state === 'running', 'not over a millisecond early');
  ok(tm.tick(190000) && tm.state === 'done' && !tm.tick(250000) && tm.remaining(250000) === 0, 'over exactly once');
  tm.add(60000, 300000);
  ok(tm.state === 'running' && tm.remaining(300000) === 60000, '+1 min on a finished timer starts a minute');
  tm.start(1e12, 0);
  ok(tm.remaining(0) === MAX_TIMER_MS, 'no timer is longer than three hours');
  tm.add(1e9, 0);
  ok(tm.remaining(0) === MAX_TIMER_MS, 'nor grows past it');
  tm.stop();
  ok(tm.state === 'idle' && tm.remaining(0) === 0 && !tm.tick(1e15), 'stopped, it is idle and never fires');
}

// ────────────────────────────────────────────────────────── 5. clusters
console.log('\n5. clustering by colour');
{
  const notes: Shape[] = [
    sticky('y1', 103, 50),
    sticky('b1', 300, 40, { fill: '#B5D8FF' }),
    sticky('y2', 500, 300, { fill: '#ffe08a' }),
    sticky('g1', 700, 50, { fill: '#BFE8B2' }),
    sticky('y3', 100, 600),
    sticky('b2', 900, 600, { fill: '#b5d8ff' }),
    sticky('x1', 50, 900, { fill: '#123456' }),
    sticky('u1', 60, 1200, { fill: 'url(https://example.invalid/x)' }),
    sticky('y4', 300, 300, { w: 200, h: 120 }),
    sticky('lock', 0, 0, { locked: true, fill: '#FFC2D9' }),
  ];
  const page = pageOf([{ id: 'r', kind: 'rect', x: 0, y: 0, w: 50, h: 50 } as Shape, ...notes]);
  const picked = clusterable(page, null);
  ok(picked.length === 9 && !picked.some((s) => s.id === 'lock' || s.id === 'r'), 'every unlocked sticky on the page, nothing else');
  ok(fillKey(notes[7]) === '#ffe08a' && fillKey(notes[1]) === '#b5d8ff' && colourName('#B5D8FF') === 'Blue' && colourName('#123456') === null,
    'a fill that is not a colour groups with the default; case does not matter');
  const plan = planClusters(picked, true)!;
  const golden = {
    groups: [
      { fill: '#ffe08a', ids: ['y1', 'y4', 'y2', 'y3', 'u1'] },
      { fill: '#bfe8b2', ids: ['g1'] },
      { fill: '#b5d8ff', ids: ['b1', 'b2'] },
      { fill: '#123456', ids: ['x1'] },
    ],
    // five yellow: three columns of the widest note (200), two rows of the tallest (160)
    boxes: [[48, 40, 680, 384], [792, 40, 208, 208], [1064, 40, 384, 208], [1512, 40, 208, 208]],
    moves: {
      y1: [92, 64], y4: [288, 84], y2: [524, 64], y3: [92, 240], u1: [308, 240],
      g1: [816, 64], b1: [1088, 64], b2: [1264, 64], x1: [1536, 64],
    },
  };
  const got = {
    groups: plan.groups.map((g) => ({ fill: g.fill, ids: g.ids })),
    boxes: plan.groups.map((g) => [g.box.x, g.box.y, g.box.w, g.box.h]),
    moves: Object.fromEntries([...plan.moves].map(([id, p]) => [id, [p.x, p.y]])),
  };
  ok(eq(got.groups, golden.groups), `palette colours first, then others; notes in reading order (${JSON.stringify(got.groups)})`);
  ok(eq(got.boxes, golden.boxes), `the group boxes, side by side from the notes' corner snapped to the grid (${JSON.stringify(got.boxes)})`);
  ok(eq(got.moves, golden.moves), `every note's place (${JSON.stringify(got.moves)})`);

  const shuffled = planClusters([...picked].reverse(), true)!;
  ok(eq([...shuffled.moves], [...plan.moves]) && eq(shuffled.groups, plan.groups), 'shuffling the input changes nothing');

  // the locked note at (0, 0) and the rectangle are in the way: the row goes below them
  const obstacles = obstaclesFor(page, picked);
  ok(eq(obstacles.map((b) => [b.x, b.y, b.w, b.h]), [[0, 0, 50, 50], [0, 0, 160, 160]]), 'what is not moved, frames aside, is in the way');
  const placed = planClusters(picked, true, obstacles)!;
  const dy = placed.moves.get('y1')!.y - plan.moves.get('y1')!.y;
  ok(dy === 168 && [...placed.moves].every(([id, p]) => p.x === plan.moves.get(id)!.x && p.y === plan.moves.get(id)!.y + dy) && placed.groups[0].box.y - 26 >= 160 + CLUSTER_GAP,
    `the whole row moves down, clear of them and with room for the titles (by ${dy})`);
  const after = JSON.parse(JSON.stringify(page)) as Page;
  const frames = applyClusters(after, planClusters(clusterable(after, null), true, obstaclesFor(after, clusterable(after, null)))!, (f) => colourName(f) ?? f.toUpperCase());
  const moved = after.shapes.filter((s): s is Shape => isShape(s) && s.kind === 'sticky' && !s.locked);
  let overlap = 0;
  for (let i = 0; i < moved.length; i++) for (let j = i + 1; j < moved.length; j++) {
    const a = moved[i], b = moved[j];
    if (a.x < b.x + b.w + CLUSTER_GAP - 1 && b.x < a.x + a.w + CLUSTER_GAP - 1 && a.y < b.y + b.h + CLUSTER_GAP - 1 && b.y < a.y + a.h + CLUSTER_GAP - 1) overlap++;
  }
  ok(overlap === 0, 'no two notes overlap, and each pair is a gap apart');
  ok(frames.length === 4 && eq(after.shapes.slice(0, 4).map((s) => s.id), frames) && eq(after.shapes.slice(0, 4).map((s) => s.text), ['Yellow', 'Green', 'Blue', '#123456']),
    'one frame per colour, named after it, behind everything');
  const holds = after.shapes.slice(0, 4).map((f) => frameMembers(after, f as Shape).map((s) => s.id).sort());
  ok(eq(holds, golden.groups.map((g) => [...g.ids].sort())), `each frame holds exactly its colour's notes (${JSON.stringify(holds)})`);
  const lock = after.shapes.find((s) => s.id === 'lock') as Shape;
  ok(lock.x === 0 && lock.y === 0, 'a locked note stays where it was');

  const sel = clusterable(page, new Set(['y1', 'b1']));
  ok(eq(sel.map((s) => s.id), ['y1', 'b1']), 'a selection of notes is clustered alone');
  ok(clusterable(page, new Set(['y1'])).length === 9, 'one selected note is not a cluster: the whole page is');
  const framed = pageOf([{ id: 'f', kind: 'frame', x: 0, y: 0, w: 1000, h: 400 } as Shape, ...notes]);
  ok(eq(clusterable(framed, new Set(['f'])).map((s) => s.id).sort(), ['b1', 'g1', 'y1', 'y2', 'y4']), 'a selected frame brings the notes inside it');
  ok(planClusters([notes[0]], true) === null && planClusters([], false) === null, 'fewer than two notes: no plan');
  // turned notes are laid out by what they cover: a note at 45 degrees takes
  // 1.4 times its width, and must not overlap its neighbour
  const turned = [sticky('t1', 0, 0, { rot: 45 }), sticky('t2', 400, 0, { rot: 45 }), sticky('t3', 800, 0), sticky('t4', 1200, 0, { rot: 30 })];
  const tp = pageOf(turned.map((x) => ({ ...x })));
  applyClusters(tp, planClusters(clusterable(tp, null), false)!);
  const tb = (tp.shapes as Shape[]).map(shapeBounds);
  let crossed = 0;
  for (let i = 0; i < tb.length; i++) for (let j = i + 1; j < tb.length; j++) {
    const a = tb[i], b = tb[j];
    if (a.x < b.x + b.w + CLUSTER_GAP - 1 && b.x < a.x + a.w + CLUSTER_GAP - 1 && a.y < b.y + b.h + CLUSTER_GAP - 1 && b.y < a.y + a.h + CLUSTER_GAP - 1) crossed++;
  }
  ok(crossed === 0 && (tp.shapes as Shape[]).every((x, i) => x.rot === turned[i].rot), `turned notes are a gap apart by what they cover, and keep their turn (${JSON.stringify(tb.map((b) => [Math.round(b.x), Math.round(b.y), Math.round(b.w)]))})`);
  const bare = planClusters(picked, false)!;
  ok(bare.moves.get('y1')!.x === 68 && bare.moves.get('y1')!.y === 40 && bare.groups[0].box.x === 48, 'without frames the grid starts at the corner itself');
}

// ─────────────────────────────────────────────────────────── 6. the badge
console.log('\n6. the badge');
{
  const s = sticky('s', 0, 0, { votes: JSON.parse('{"a\\"><script>x</script>":3,"me":2,"__proto__":7,"them":1}') });
  const b = voteBadge(s, 'me');
  const texts = [...b.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
  ok(eq(texts, ['3']), `the badge's only text is the total (${JSON.stringify(texts)})`);
  ok(!/script|__proto__|them|"me"/.test(b) && (b.match(/<rect/g) ?? []).length === 2, 'no voter id reaches the markup; your own dots add the inner ring');
  ok((voteBadge(s, 'nobody').match(/<rect/g) ?? []).length === 1, 'without your dots, no ring');
  ok(voteBadge(sticky('n', 0, 0), 'me') === '' && voteBadge(sticky('n', 0, 0, { votes: { a: -3 } }), 'me') === '', 'no badge without a vote');
  const lots: Record<string, number> = {};
  for (let i = 0; i < 60; i++) lots[`v${i}`] = 20;
  ok(/>999\+<\/text>/.test(voteBadge(sticky('l', 0, 0, { votes: lots }))), 'past 999 it says 999+');
  ok(!shapeMarkup(s, estimate).includes('999') && !/>3<\/text>/.test(shapeMarkup(s, estimate)) && />3<\/text>/.test(shapeMarkup(s, estimate, { votes: true })),
    'shapeMarkup draws the badge only when asked');
  const page = pageOf([s]);
  const route = (e: Parameters<typeof routeEdge>[0]) => routeEdge(e, () => undefined, 2);
  ok(!/>3<\/text>/.test(pageSvg(page, route, estimate).svg) && />3<\/text>/.test(pageSvg(page, route, estimate, { votes: true }).svg),
    'an export leaves votes out unless asked');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
