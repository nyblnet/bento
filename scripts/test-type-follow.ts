// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Where a cursor goes when somebody else edits (type/src/follow.ts), and that undo
// takes back only my edits. Two copies of a document, the real sync engine, no DOM.
//
//   node --no-warnings scripts/test-type-follow.ts
import { edits, shift, captureView, RemoteChange, type Pos } from '../type/src/follow.ts';
import { SyncState } from '../type/src/sync/crdt.ts';
import { Store } from '../type/src/store.ts';
import { spliceText } from '../type/src/model.ts';
import { trackEdit } from '../type/src/track.ts';
import { commentsOnEdit } from '../type/src/comments.ts';
import type { Block, TypeDoc } from '../type/src/model.ts';

let checks = 0, failures = 0;
const ok = (c: unknown, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
let seed = 7;
const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };   // not `seed % n`: its lowest bit just alternates
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const doc = (body: Partial<Block>[]) => ({ format: 'bento/type', formatVersion: 1, docId: 'd', title: 't', footnotes: {}, comments: {}, revisions: [], body: body.map((b, i) => ({ id: `p${i}`, kind: 'para', text: '', ...b })) }) as unknown as TypeDoc;

/** One copy: a document, its engine, and what it last sent. */
class Copy {
  doc: TypeDoc; engine: SyncState; shadow: string;
  constructor(d: TypeDoc, actor: string) { this.doc = clone(d); this.engine = new SyncState(actor); this.engine.adopt(this.doc as never); this.shadow = JSON.stringify(this.doc); }
  flush() { const ops = this.engine.diff(JSON.parse(this.shadow), this.doc as never, { text: true, places: true }); this.shadow = JSON.stringify(this.doc); return clone(ops); }
  hear(ops: ReturnType<Copy['flush']>, near: string[]) {
    const v = captureView(this.doc, this.engine, near);
    this.engine.apply(this.doc as never, ops);
    this.shadow = JSON.stringify(this.doc);
    return new RemoteChange(v, this.doc, this.engine);
  }
  block(id: string) { return this.doc.body.find(b => b.id === id)!; }
  text(id: string, fn: (t: string) => string) { const b = this.block(id); b.text = fn(b.text); }
}
const pair = (body: Partial<Block>[]) => { const d = doc(body); return [new Copy(d, 'aa'), new Copy(d, 'bb')] as const; };

console.log('\n=== the edits between two texts ===');
{
  let bad = 0, long = 0;
  for (let i = 0; i < 3000; i++) {
    const a = Array.from({ length: rnd(30) }, () => 'ab c'[rnd(4)]).join('');
    let b = a;
    for (let k = rnd(4); k >= 0; k--) { const at = rnd(b.length + 1); b = b.slice(0, at) + 'abx'.slice(0, rnd(3)) + b.slice(at + rnd(3)); }
    const list = edits(a, b);
    let out = a;
    for (const e of [...list].reverse()) out = out.slice(0, e.from) + e.text + out.slice(e.to);
    if (out !== b || list.some((e, j) => j && e.from <= list[j - 1].to)) bad++;
    for (let at = 0; at <= a.length; at++) for (const s of [false, true]) { const n = shift(a, b, at, s); if (n < 0 || n > b.length) long++; }
  }
  ok(!bad, `3,000 random pairs: applied to the first, they give the second (${bad} wrong)`);
  ok(!long, `and no place falls outside the text (${long})`);
  ok(edits('the cat sat', 'xthe cat saty').length === 2, 'a change at both ends is two edits, not one of everything');
  const t0 = performance.now();
  edits('a'.repeat(40000) + 'x', 'b'.repeat(40000) + 'x');
  ok(performance.now() - t0 < 250, `40,000 letters replaced: ${Math.round(performance.now() - t0)} ms`);
}

console.log('\n=== a cursor stays behind its letter ===');
{
  const [a, b] = pair([{ text: 'aa' }]);
  a.text('p0', () => 'aaa'); a.text('p0', t => t); // which of the three is new cannot be seen in the text
  b.hear(a.flush(), ['p0']);
  b.text('p0', t => t + 'b');
  const c = a.hear(b.flush(), ['p0']);
  ok(c.map({ id: 'p0', at: 3 }).at === 3, 'a letter put after it does not take it along');
  const [x, y] = pair([{ text: 'one two three' }]);
  x.text('p0', t => `>> ${t}`); x.text('p0', t => `${t}!`);          // both ends, one message
  const d = y.hear(x.flush(), ['p0']);
  ok(d.map({ id: 'p0', at: 7 }).at === 10, 'nor do two edits sent as one, around it');
  ok(d.map({ id: 'p0', at: 4 }, true).at === 7, 'nor one at the start of a selection');
}
{
  // random typing by both, in one paragraph; mine must come out whole and in order
  let bad = 0, apart = 0;
  for (let run = 0; run < 400; run++) {
    const [a, b] = pair([{ text: 'some words that were here before' }]);
    const at = [rnd(32), rnd(32)], typed = ['', ''], me = [a, b];
    let wire: [number, ReturnType<Copy['flush']>][] = [];
    const deliver = () => { for (const [to, ops] of wire) { const w = me[to].flush(); if (w.length) next.push([1 - to, w]); const c = me[to].hear(ops, ['p0']); at[to] = c.map({ id: 'p0', at: at[to] }).at; } wire = next; next = []; };
    let next: typeof wire = [];
    for (let step = 0; step < 24; step++) {
      const i = rnd(2);
      const ch = (i ? 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' : '0123456789!#$%*+-=?@^_~|:;')[typed[i].length];
      me[i].text('p0', t => t.slice(0, at[i]) + ch + t.slice(at[i])); at[i]++; typed[i] += ch;
      if (rnd(3) === 0) wire.push([1 - i, me[i].flush()]);
      if (rnd(4) === 0) deliver();
    }
    for (let k = 0; k < 6; k++) { for (const i of [0, 1]) { const w = me[i].flush(); if (w.length) wire.push([1 - i, w]); } deliver(); }
    if (a.block('p0').text !== b.block('p0').text) apart++;
    const t = a.block('p0').text;
    if (t.replace(/[^A-Z]/g, '') !== typed[1] || t.replace(/[a-z A-Z]/g, '') !== typed[0]) bad++;
  }
  ok(!apart, `400 runs of both typing at random: the copies agree (${apart} do not)`);
  ok(!bad, `and what each typed is there once, in order (${bad} are not)`);
}

console.log('\n=== two people suggesting in one paragraph ===');
const RUNS = Number(process.env.RUNS) || 200;
// Who wrote the paragraph they are in matters: the letters of a file belong to neither copy.
// And two people can go by one name: anybody who never gave one is Anonymous.
for (const names of [['Ann', 'Ben'], ['Ann', 'Ann']]) for (const wrote of ['the file', 'the first', 'the second']) {
  let wrong = 0, apart = 0, busy = 0;
  for (let run = 0; run < RUNS; run++) {
    const words = 'some words that were here before';
    const [a, b] = pair([{ text: wrote === 'the file' ? words : '' }]), me = [a, b];
    if (wrote !== 'the file') { const [x, y] = wrote === 'the first' ? [a, b] : [b, a]; x.text('p0', () => words); y.hear(x.flush(), ['p0']); }
    const since = me.map(c => c.engine.lamport);           // as the editor asks: nobody has typed for a while
    const at = [rnd(32), rnd(32)], typed = ['', ''];
    let wire: [number, ReturnType<Copy['flush']>][] = [];
    // `held`: what is on its way to one of them arrives late, all of it at once
    const deliver = (held = -1) => {
      const now = wire.filter(([to]) => to !== held); wire = wire.filter(([to]) => to === held);
      for (const [to, ops] of now) {
        const w = me[to].flush(); if (w.length) wire.push([1 - to, w]);
        const c = me[to].hear(ops, ['p0']);
        at[to] = c.map({ id: 'p0', at: at[to] }).at;
        const marks = c.ownMarks('p0', m => m.by === names[to], since[to]);
        // a correction goes out by itself, soon, ahead of the next letter
        if (marks) { me[to].block('p0').marks = marks; if (rnd(2)) { const f = me[to].flush(); if (f.length) wire.push([1 - to, f]); } }
      }
    };
    for (let step = 0; step < 20; step++) {
      const i = rnd(2), ch = (i ? 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' : '0123456789!#$%*+-=?@^_~|:;')[typed[i].length];
      const blk = me[i].block('p0'), next = { ...spliceText(blk, at[i], 0, ch) };
      Object.assign(blk, { marks: undefined }, trackEdit(blk, next, names[i], `t${step}`, at[i] + 1));
      at[i]++; typed[i] += ch;
      if (rnd(3) === 0) wire.push([1 - i, me[i].flush()]);
      if (rnd(4) === 0) deliver(rnd(3) - 1);
    }
    let k = 0;
    for (; k < 30; k++) { for (const i of [0, 1]) { const w = me[i].flush(); if (w.length) wire.push([1 - i, w]); } if (!wire.length) break; deliver(); }
    if (k === 30) busy++;
    const p0 = a.block('p0'), q0 = b.block('p0');
    if (JSON.stringify(p0.marks) !== JSON.stringify(q0.marks) || p0.text !== q0.text) apart++;
    const by = (ch: string, i: number) => (/[A-Z]/.test(ch) ? names[1] : /[a-z ]/.test(ch) ? undefined : names[0]) === (p0.marks ?? []).find(m => m.t === 'ins' && m.from <= i && i < m.to)?.by;
    if (![...p0.text].every(by)) { wrong++; if (process.env.SHOW) console.log(run, p0.text, JSON.stringify(p0.marks), typed); }
  }
  ok(!apart && !busy, `${RUNS} runs, ${names.join(' and ')}, in words of ${wrote}: both end with the same text and marks, and stop sending (${apart} apart, ${busy} still sending)`);
  ok(!wrong, `every letter is marked as typed by who typed it, and nothing else is (${wrong} runs are not so)`);
}
// The same as it goes between two computers: every letter is sent at once and takes a while,
// a correction is sent by itself, and nothing is sent just because something arrives.
for (const names of [['Ann', 'Ben'], ['Ann', 'Ann']]) for (const wrote of ['the file', 'the first', 'the second']) {
  let wrong = 0, apart = 0;
  for (let run = 0; run < RUNS; run++) {
    const words = 'words here before.';
    const [a, b] = pair([{ text: wrote === 'the file' ? words : '' }]), me = [a, b];
    if (wrote !== 'the file') { const [x, y] = wrote === 'the first' ? [a, b] : [b, a]; x.text('p0', () => words); y.hear(x.flush(), ['p0']); }
    const since = me.map(c => c.engine.lamport), at = [rnd(6), words.length], typed = ['', ''];
    const wire: ReturnType<Copy['flush']>[][] = [[], []];     // to each of them, in order
    const send = (i: number) => { const w = me[i].flush(); if (w.length) wire[1 - i].push(w); };
    const hear = (to: number, n: number) => {
      for (const ops of wire[to].splice(0, n)) {
        const c = me[to].hear(ops, ['p0']);
        at[to] = c.map({ id: 'p0', at: at[to] }).at;
        const marks = c.ownMarks('p0', m => m.by === names[to], since[to]);
        if (marks) { me[to].block('p0').marks = marks; send(to); }
      }
    };
    for (let step = 0; typed[0].length + typed[1].length < 12; step++) {
      const i = rnd(2);
      if (typed[i].length < 6) {
        const ch = (i ? 'UVWXYZ' : '012345')[typed[i].length], blk = me[i].block('p0');
        Object.assign(blk, { marks: undefined }, trackEdit(blk, { ...spliceText(blk, at[i], 0, ch) }, names[i], `t${step}`, at[i] + 1));
        at[i]++; typed[i] += ch; send(i);
      }
      if (rnd(3) === 0) hear(rnd(2), 1 + rnd(4));
    }
    for (let k = 0; k < 40 && wire.some(w => w.length); k++) hear(rnd(2), 1 + rnd(3));
    for (let k = 0; k < 40 && wire.some(w => w.length); k++) for (const i of [0, 1]) hear(i, 1);
    const p0 = a.block('p0'), q0 = b.block('p0');
    if (JSON.stringify(p0.marks) !== JSON.stringify(q0.marks) || p0.text !== q0.text) apart++;
    const by = (ch: string, i: number) => (/[U-Z]/.test(ch) ? names[1] : /[a-z .]/.test(ch) ? undefined : names[0]) === (p0.marks ?? []).find(m => m.from <= i && i < m.to)?.by;
    if (![...p0.text].every(by)) { wrong++; if (process.env.SHOW) console.log(run, p0.text, JSON.stringify(p0.marks), typed); }
  }
  ok(!apart, `${RUNS} runs over a slow line, ${names.join(' and ')}, in words of ${wrote}: both end with the same (${apart} do not)`);
  ok(!wrong, `and only what was typed is marked (${wrong} runs are not so)`);
}
{
  const [a, b] = pair([{ text: 'one mine two', marks: [{ t: 'ins', from: 4, to: 9, by: 'Ann', at: 't' }] as never }]);
  delete b.block('p0').marks;
  const c = a.hear(b.flush(), ['p0']);
  ok(c.ownMarks('p0', m => m.by === 'Ann') === null, 'a suggestion of mine that they accept stays accepted');
}
// And not at random but every order there is, of two letters each and their arrival. `late`: how
// many letters the second has typed before its editor knows that it is in this paragraph.
{
  const count = (names: string[], late: number) => {
    let orders = 0, wrong = 0, apart = 0;
    /** One order as far as `path` says; what can come next, or nothing when all is typed. */
    const play = (path: number[]): number[] => {
      const [a, b] = pair([{ text: 'here now.' }]), me = [a, b], since = me.map(c => c.engine.lamport), at = [2, 9], typed = [0, 0];
      const wire: ReturnType<Copy['flush']>[][] = [[], []];
      const send = (i: number) => { const w = me[i].flush(); if (w.length) wire[1 - i].push(w); };
      const step = (x: number) => {
        const i = x % 2, knows = !i || typed[1] >= late;
        if (x < 2) {
          const blk = me[i].block('p0');
          Object.assign(blk, { marks: undefined }, trackEdit(blk, { ...spliceText(blk, at[i], 0, (i ? 'XY' : '01')[typed[i]]) }, names[i], 't', at[i] + 1));
          at[i]++; typed[i]++; send(i);
          return;
        }
        const c = me[i].hear(wire[i].shift()!, knows ? ['p0'] : []);
        at[i] = knows ? c.map({ id: 'p0', at: at[i] }).at : me[i].block('p0').text.indexOf('.XY'[typed[i]]) + 1;   // the page keeps it there
        const marks = knows ? c.ownMarks('p0', m => m.by === names[i], since[i]) : null;
        if (marks) { me[i].block('p0').marks = marks; send(i); }
      };
      path.forEach(step);
      if (typed[0] + typed[1] < 4) return [0, 1].filter(i => typed[i] < 2).concat([0, 1].filter(i => wire[i].length).map(i => i + 2));
      for (let k = 0; k < 60 && wire.some(w => w.length); k++) for (const i of [0, 1]) if (wire[i].length) step(i + 2);
      orders++;
      const p = a.block('p0'), q = b.block('p0'), by = (i: number) => (p.marks ?? []).find(m => m.from <= i && i < m.to)?.by;
      if (p.text !== q.text || JSON.stringify(p.marks) !== JSON.stringify(q.marks)) apart++;
      if (![...p.text].every((ch, i) => by(i) === (/[XY]/.test(ch) ? names[1] : /[01]/.test(ch) ? names[0] : undefined))) wrong++;
      return [];
    };
    const walk = (path: number[]): void => { for (const x of play(path)) walk([...path, x]); };
    walk([]);
    return { orders, wrong, apart };
  };
  for (const names of [['Ann', 'Ben'], ['Ann', 'Ann']]) {
    const r = count(names, 0);
    ok(r.orders > 800 && !r.wrong && !r.apart, `every order of two letters each, ${names.join(' and ')}: only what was typed is marked, the same in both (${r.orders} orders, ${r.wrong} wrong, ${r.apart} apart)`);
  }
  const r = count(['Ann', 'Ben'], 2);
  ok(r.wrong > 0 && !r.apart, `control: an editor that learns too late where it is gets them wrong (${r.wrong} of ${r.orders})`);
}
/** Of two values the later one stays: make this copy's next one the later. */
const later = (c: Copy) => { (c.engine as { lamport: number }).lamport += 100; };
{
  // …also while I type in front of it, letters they have not seen: their marks are counted without them.
  // (Taking such an acceptance BACK in that second is not told apart from a slipped mark.)
  const mark = { t: 'ins', from: 4, to: 9, by: 'Ann', at: 't' };
  const say = (c: Copy) => (c.block('p0').marks ?? []).map(m => `${m.t} ${c.block('p0').text.slice(m.from, m.to)}`).join();
  const go = (start: unknown[], theirs: (c: Copy) => void) => {
    const [a, b] = pair([{ text: 'one mine two and more.', marks: start as never }]), since = a.engine.lamport;
    for (const ch of 'xyz') { const p = a.block('p0'); Object.assign(p, trackEdit(p, { ...spliceText(p, 2, 0, ch) }, 'Ann', 't2', 3)); }
    a.flush(); later(b); theirs(b);
    const c = a.hear(b.flush(), ['p0']), marks = c.ownMarks('p0', m => m.by === 'Ann', since);
    if (marks) a.block('p0').marks = marks;
    return say(a);
  };
  const accepted = go([mark], c => { delete c.block('p0').marks; });
  ok(accepted === 'ins zyx', `accepted while I type before it: accepted, and what I type is marked (${accepted})`);
}
{
  const long = 'The supplier shall keep records of the work. '.repeat(120), [a, b] = pair([{ text: long, marks: Array.from({ length: 100 }, (_, i) => ({ t: 'ins', from: i * 50, to: i * 50 + 9, by: 'Ben', at: 't' })) as never }]), since = a.engine.lamport;
  a.text('p0', t => `${'typed just now, all of it '.repeat(2)}${t}`); a.flush();
  later(b); b.block('p0').marks = (b.block('p0').marks ?? []).slice(1);
  const c = a.hear(b.flush(), ['p0']), t0 = performance.now();
  c.ownMarks('p0', m => m.by === 'Ann', since);
  ok(performance.now() - t0 < 400, `a paragraph of ${long.length} letters with 100 suggestions: ${Math.round(performance.now() - t0)} ms`);
}

console.log('\n=== split and joined by somebody else ===');
const split = (c: Copy, id: string, at: number, nid: string) => { const i = c.doc.body.findIndex(b => b.id === id), b = c.doc.body[i]; c.doc.body.splice(i, 1, { ...b, text: b.text.slice(0, at) }, { ...b, id: nid, text: b.text.slice(at) }); };
const join = (c: Copy, i: number) => { const [p, q] = c.doc.body.slice(i, i + 2); c.doc.body.splice(i, 2, { ...p, text: p.text + q.text }); };
{
  const [a, b] = pair([{ text: 'before' }, { text: 'one two three four' }, { text: 'after' }]);
  split(a, 'p1', 8, 'n1');
  const c = b.hear(a.flush(), ['p1']);
  const go = (at: number) => { const p = c.map({ id: 'p1', at }); return `${p.id}:${p.at}`; };
  ok(go(3) === 'p1:3' && go(8) === 'p1:8' && go(13) === 'n1:5' && go(18) === 'n1:10', `split: each place goes with its words (${[3, 8, 13, 18].map(go)})`);
  const s = c.map({ id: 'p1', at: 8 }, true);
  ok(s.id === 'n1' && s.at === 0, 'and a selection that starts there starts in the new one');
  join(a, 1);
  const d = b.hear(a.flush(), ['p1', 'n1']);
  const p = d.map({ id: 'n1', at: 5 });
  ok(p.id === 'p1' && p.at === 13, `joined: and back (${p.id}:${p.at})`);
}
{
  // I had typed letters they had not seen
  const [a, b] = pair([{ text: 'one two three four' }]);
  b.text('p0', t => t.replace('three', 'thrXYee')); const mine = b.flush();
  split(a, 'p0', 8, 'n1');
  const c = b.hear(a.flush(), ['p0']);
  const s = c.strays('p0');
  ok(s.length === 1 && s[0].text === 'XY' && s[0].into === 'n1' && s[0].at === 3, `letters left behind by a split are found (${JSON.stringify(s)})`);
  const p = c.map({ id: 'p0', at: 13 });
  ok(p.id === 'n1' && p.at === 5, `and the cursor after them goes where they are going (${p.id}:${p.at})`);
  void mine;
}

{
  const go = (c: RemoteChange, id: string, at: number) => { const p = c.map({ id, at }); return `${p.id}:${p.at}`; };
  let [a, b] = pair([{ text: 'one two three four' }, { text: 'after' }]);
  split(a, 'p0', 8, 'n1'); split(a, 'n1', 6, 'n2');
  let c = b.hear(a.flush(), ['p0']);
  ok(go(c, 'p0', 12) === 'n1:4' && go(c, 'p0', 17) === 'n2:3', `split in three at once (${go(c, 'p0', 12)}, ${go(c, 'p0', 17)})`);
  [a, b] = pair([{ text: 'The first. The second. The third.' }, { text: 'after' }]);
  a.text('p0', t => t.replace('The second. ', '')); a.doc.body.splice(1, 0, { id: 'n1', kind: 'para', text: 'The second. ' } as Block);
  c = b.hear(a.flush(), ['p0']); c.just = Infinity;
  ok(go(c, 'p0', 30) === 'p0:18' && !c.strays('p0').length, `a sentence moved out is not a split: what stayed, stays (${go(c, 'p0', 30)})`);
  [a, b] = pair([{ text: 'zero words here' }, { text: 'one words here' }, { text: 'two words here' }]);
  join(a, 0); join(a, 0);
  c = b.hear(a.flush(), ['p2']);
  ok(go(c, 'p2', 4) === 'p0:33' && !c.lost('p2'), `two joins at once: followed to the end (${go(c, 'p2', 4)})`);
  [a, b] = pair([{ text: 'zero words here' }, { text: 'one words here' }, { text: 'two other things' }]);
  a.doc.body.splice(0, 3, { ...a.doc.body[0], text: 'zero w' + 'other things' });
  c = b.hear(a.flush(), ['p2']);
  ok(go(c, 'p2', 9) === 'p0:11' && !c.lost('p2'), `pulled in by a deletion over three (${go(c, 'p2', 9)})`);
  const t0 = performance.now(), long = 'The supplier shall keep records of the work. '.repeat(120);
  [a, b] = pair([{ text: long }]);
  a.text('p0', t => t.split(' ').map((w, i) => (i % 3 ? w : `w${i}`)).join(' '));
  c = b.hear(a.flush(), ['p0']);
  for (let at = 0; at <= long.length; at++) c.map({ id: 'p0', at });
  ok(performance.now() - t0 < 1500, `every place in a rewritten paragraph of ${long.length} letters: ${Math.round(performance.now() - t0)} ms`);
}
{
  // something mended further up, or a letter typed, and Enter, all in one message. (While that went as ONE change,
  // everything behind the first letter was gone, and a split was easy to see. What lies between is kept now.)
  const T = 'We met on Tuesday. The plan was too costly, so we agreed to look for a cheaper one.', E = T.indexOf(',') + 1;
  for (const [what, first, second] of [['a word mended', T.slice(0, E).replace('Tuesday', 'Monday'), T.slice(E)], ['a letter typed', `${T.slice(0, E - 1)}a`, T.slice(E - 1)]]) {
    const [a, b] = pair([{ text: T }]), i = a.doc.body.findIndex(x => x.id === 'p0');
    b.text('p0', t => t.replace('cheaper', 'XYcheaper')); b.flush();
    a.text('p0', () => first); a.doc.body.splice(i + 1, 0, { ...a.block('p0'), id: 'n1', text: second });
    const c = b.hear(a.flush(), ['p0']), at = c.map({ id: 'p0', at: T.indexOf('look') }), l = c.strays('p0');
    ok(at.id === 'n1' && second.slice(at.at).startsWith('look') && l.length === 1 && l[0].text === 'XY' && l[0].into === 'n1', `${what} and Enter at once: my place and my letters go along (${at.id}:${at.at}, ${JSON.stringify(l)})`);
  }
}

console.log('\n=== deleted by somebody else ===');
{
  const [a, b] = pair([{ text: 'first' }, { text: 'theirs ' }, { text: 'last' }]);
  const visit = { id: 'p1', since: b.engine.lamport, text: 'theirs ' };
  b.text('p1', t => `${t}mine`); a.hear(b.flush(), []);
  a.doc.body.splice(1, 1);
  const c = b.hear(a.flush(), ['p1']);
  ok(c.lost('p1') && JSON.stringify(c.typed(visit)) === '[[7,11]]', `only what I typed on this visit is mine to keep (${JSON.stringify(c.typed(visit))})`);
  ok(JSON.stringify(c.typed({ ...visit, since: b.engine.lamport })) === '[]', 'and nothing, had I come to it afterwards');
  const p = c.map({ id: 'p1', at: 9 });
  ok(p.id === 'p0' && p.at === 5, `with nothing kept, the cursor waits at the end of the one before (${p.id}:${p.at})`);
}

console.log('\n=== undo takes back mine only ===');
{
  const store = new Store(doc([{ text: 'one two' }, { text: 'three' }]));
  const engine = new SyncState('me'); engine.adopt(store.doc as never);
  const theirs = (fn: (d: TypeDoc) => void) => { const v = captureView(store.doc, engine, []); fn(store.doc); store.touch(new RemoteChange(v, store.doc, engine)); };
  store.commit(d => { d.body[0].text = 'one MINE two'; }, { scope: { block: 'p0' }, run: 'r' });
  theirs(d => { d.body[0].text += ' THEIRS'; });
  store.commit(d => { d.body[0].text = d.body[0].text.replace('MINE', 'MINE!'); }, { scope: { block: 'p0' }, run: 'r' });
  store.undo();
  ok(store.doc.body[0].text === 'one two THEIRS', `a typing run around their edit (${store.doc.body[0].text})`);
  store.redo();
  ok(store.doc.body[0].text === 'one MINE! two THEIRS', `and redo puts back mine beside theirs (${store.doc.body[0].text})`);
  store.commit(d => { d.body.splice(1, 1); });                       // a whole-document step
  theirs(d => { d.body.unshift({ id: 'new', kind: 'para', text: 'new' } as Block); d.title = 'their title'; (d as unknown as Record<string, unknown>).assets = { pic: 'data:x' }; });
  store.undo();
  ok(store.doc.body.map(b => b.text).join('|') === 'new|one MINE! two THEIRS|three' && store.doc.title === 'their title', `a paragraph of theirs, and their title, survive undoing a deletion of mine (${store.doc.body.map(b => b.text).join('|')})`);
  ok((store.doc as unknown as { assets?: Record<string, string> }).assets?.pic === 'data:x', 'and so does a picture they added');
}

{
  // done whole, or refused: never at the cost of what they wrote
  const run = (body: Partial<Block>[], mine: (s: Store) => void, theirs: (d: TypeDoc) => void) => {
    const store = new Store(doc(body)), engine = new SyncState('me'); engine.adopt(store.doc as never);
    let said = 0; store.onRefused = () => { said++; };
    store.commit(d => { d.body[1].text += ' first'; }, { scope: { block: 'p1' } });
    mine(store);
    const v = captureView(store.doc, engine, []); theirs(store.doc); store.touch(new RemoteChange(v, store.doc, engine));
    const was = JSON.stringify(store.doc.body), done = store.undo();
    return { store, done, said, same: JSON.stringify(store.doc.body) === was, text: () => store.doc.body.map(b => b.text).join('|') };
  };
  const cut = (s: Store) => s.commit(d => { const b = d.body[0]; d.body.splice(0, 1, { ...b, text: 'one ' }, { ...b, id: 'n', text: 'two' }); });
  let r = run([{ text: 'one two' }, { text: 'last' }], cut, d => { d.body[1].text += ' THEIRS'; });
  ok(!r.done && r.said === 1 && r.same, `I split a paragraph, they write in the new half: refused, and said (${r.text()})`);
  ok(r.store.undo() && r.text() === 'one |two THEIRS|last', `and the next one takes back the step before (${r.text()})`);
  r = run([{ text: 'one two' }, { text: 'last' }], cut, d => { d.body[0].text = `THEIRS ${d.body[0].text}`; });
  ok(r.done && r.text() === 'THEIRS one two|last first', `they write in the first half: joined again, theirs kept (${r.text()})`);
  const bold = (from: number, to: number) => [{ t: 'b', from, to }] as never;
  const mark = (b: Block) => (b.marks ?? []).map(m => b.text.slice(m.from, m.to)).join();
  r = run([{ text: 'one two' }, { text: 'last' }], s => s.commit(d => { d.body[0].text = 'MINE one two'; }, { scope: { block: 'p0' } }), d => { d.body[0].marks = bold(9, 12); });
  ok(r.done && r.text() === 'one two|last first' && mark(r.store.doc.body[0]) === 'two', `their bold stays on its word when my typing goes (${mark(r.store.doc.body[0])})`);
  r = run([{ text: 'one two' }, { text: 'last' }], s => s.commit(d => { d.body[0].kind = 'h1'; }, { scope: { block: 'p0' } }), d => { d.body[0].kind = 'h2'; });
  ok(!r.done && r.said === 1 && r.store.doc.body[0].kind === 'h2', 'we both changed the style: refused');
  const note = (id: string) => (d: TypeDoc) => { d.comments = { ...d.comments, [id]: { id } } as never; };
  r = run([{ text: 'one two' }, { text: 'last' }], s => s.commit(note('mine')), note('theirs'));
  ok(r.done && Object.keys(r.store.doc.comments ?? {}).join() === 'theirs', `a comment of mine goes, theirs beside it stays (${Object.keys(r.store.doc.comments ?? {})})`);
}

console.log('\n=== and the comments on the words ===');
{
  type Th = { block: string; from: number; to: number; orphan?: boolean; resolved?: boolean; messages: unknown[] };
  const text = 'Alpha beta gamma delta', thread = (from: number, to: number) => ({ id: 'k', block: 'p0', from, to, quote: text.slice(from, to), messages: [{ id: 'm', author: 'Ann', at: 't', text: 'q' }] });
  const go = (now: string, theirs: (d: TypeDoc) => void = () => {}, on = thread(6, 10)) => {
    const store = new Store({ ...doc([{ text }, { text: 'last' }]), comments: { k: on } } as never), engine = new SyncState('me'); engine.adopt(store.doc as never);
    const said = (): string => { const k = store.doc.comments?.k as unknown as Th | undefined, b = store.doc.body.find(x => x.id === k?.block); return !k ? 'gone' : k.orphan ? 'detached' : `${b?.text.slice(k.from, k.to)}${k.resolved ? ' resolved' : ''}${k.messages.length > 1 ? ' +1' : ''}`; };
    store.commit(d => { const b = d.body[0], was = b.text; b.text = now; commentsOnEdit(d, 'p0', was, now); }, { scope: { block: 'p0' } });
    const mid = said(), v = captureView(store.doc, engine, ['p0']); theirs(store.doc); store.touch(new RemoteChange(v, store.doc, engine));
    store.undo(); const back = said(); store.redo(); const again = said(); store.undo();
    return `${mid} > ${back} > ${again} > ${said()}`;
  };
  const edit = (f: (t: string) => string) => (d: TypeDoc) => { const b = d.body[0], was = b.text; b.text = f(was); commentsOnEdit(d, 'p0', was, b.text); };
  const k = (f: (t: Th) => void) => (d: TypeDoc) => { const t = structuredClone(d.comments!.k) as unknown as Th; f(t); d.comments = { k: t } as never; };
  const is = (got: string, want: string, what: string) => ok(got === want, `${what} (${got})`);
  is(go('Alpha gamma delta'), 'detached > beta > detached > beta', 'deleted with its words, back with them, and so with redo');
  is(go('Alpha be gamma delta'), 'be > beta > be > beta', 'cut short, and whole again');
  is(go('MORE Alpha beta gamma delta'), 'beta > beta > beta > beta', 'typed before it: on the same words after undo');
  is(go('Alpha gamma delta', edit(t => `THEIRS ${t}!`)), 'detached > beta > detached > beta', 'also when somebody has typed around it since');
  is(go('Alpha gamma delta', k(t => { t.messages.push({}); t.resolved = true; })), 'detached > beta resolved +1 > detached > beta resolved +1', 'a reply and a tick made since are kept');
  is(go('Alpha gamma delta', d => { d.comments = {}; }), 'detached > gone > gone > gone', 'a comment somebody deleted stays deleted');
}

const p: Pos = { id: 'p0', at: 0 }; void p;
console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
