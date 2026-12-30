#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHAT WAS TYPED JUST BEFORE AND JUST AFTER A SWITCH IN A MENU. The random lives edit, save, close, open, and are live or not. A person can do more to a shared
// workbook: stop sharing and start again, save it as a new one, reset access, hand out an invitation, make a template of it, import into it, open its file twice.
// None of those is in the lives, and twice something typed around one of them reached nobody without a word. Ten hand-made cases, two people and the real relay code.
//
//   node scripts/test-dash-doors.ts

import { Win, copy, local, online, relayOf, settle, sharedBook, until } from './lib/dash-live-room.ts'
const { duplicateWorkbook } = await import('../dash/src/about.ts') as any, { inviteCopy, readerCopy } = await import('../dash/src/share.ts') as any, { forkTemplate } = await import('../dash/src/saveui.ts') as any
const { importPatches } = await import('../dash/src/xlsx.ts') as any

let checks = 0, failures = 0
const ok = (c: unknown, m: string, more?: unknown): void => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}${c || more === undefined ? '' : `\n        ${JSON.stringify(more)?.slice(0, 500)}`}`) }
const open = async (...l: any[]): Promise<void> => { await until(() => l.every((w) => w.tr?.status === 'open' && !w.tr.inReplay), 4000); await settle(120) }
const pair = async (): Promise<[any, any, any]> => { const F: any = await sharedBook(), A: any = new Win(F).join(), B: any = new Win(F).join(); await open(A, B); return [F, A, B] }
/** each of these cells, in each window */
const has = (l: any[], want: Record<string, unknown>): boolean => l.every((w) => Object.entries(want).every(([k, v]) => w.cell(k) === v))
const see = (l: any[], ks: string[]): unknown => l.map((w) => ks.map((k) => w.cell(k) ?? null))
const stop = (w: any): void => { w.leave(); online.stopSharing(w.session, w.store) }
const start = async (w: any): Promise<void> => { w.tr = await online.startSharing(w.session, w.store); await until(() => w.tr?.status === 'open' && !w.tr.inReplay, 4000) }
const end = (...l: any[]): void => { for (const w of l) { online.disconnectOnline(w.session); w.close() } }

console.log('sharing is stopped, and started again')
{ const [, A, B] = await pair(); A.set('B1', 'before'); await settle(80); stop(A); A.set('B2', 'while stopped'); B.set('C1', 'meanwhile'); await start(A); A.set('B3', 'after')
  const want = { B1: 'before', B2: 'while stopped', B3: 'after', C1: 'meanwhile' }; ok(await until(() => has([A, B], want) && A.see() === B.see(), 5000), 'what was typed before, while it was stopped, and after is there for both', see([A, B], Object.keys(want))); end(A, B) }
{ const [, A, B] = await pair(); A.set('B1', 'before'); await settle(80); stop(A); A.set('B2', 'while stopped'); A.set('D1', 'SECRET'); A.set('D1', null); A.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [1], v: ['row'] }); A.commit({ op: 'setCells', sheet: 't', col: 'c', rids: [1], v: ['SECRET'] }); A.commit({ op: 'setCells', sheet: 't', col: 'c', rids: [1], v: [null] }); B.set('C1', 'meanwhile'); const f = copy(A.file()); end(A); const O: any = new Win(f); O.set('B3', 'opened again'); await start(O); O.set('B4', 'after')
  const want = { B1: 'before', B2: 'while stopped', B3: 'opened again', B4: 'after', C1: 'meanwhile' }; ok(await until(() => has([O, B], want), 5000), '…and so when the file was saved and closed in between', see([O, B], Object.keys(want))); ok(O.see() === B.see(), '…and both are the same'); ok(!JSON.stringify(f).includes('SECRET') && f.collab.sync?.log === undefined && f.collab.on === false, '…what was typed and removed while it was stopped is not in the file, nor is a list of edits'); end(O, B) }
// …and somebody who wrote in the same places meanwhile is told, also when the room has gone and only a state says it
{ const [F, A, B] = await pair(), lost: any[] = []; B.session.onClash = (l: any[]) => lost.push(...l.map((x) => x.yours)); stop(A); const w = (x: any, v: string): void => { x.set('A2', v); x.commit({ op: 'setCells', sheet: 't', col: 'c', rids: [1], v: [v] }) }; for (const v of ['1', '2', '3', 'of A']) w(A, v); w(B, 'of B'); await settle(150); const f = copy(A.file()); end(A); B.leave(); await settle(60); relayOf(F).expire(); B.join(); await open(B)
  const O: any = new Win(f); await start(O); const one = await until(() => O.see() === B.see(), 4000); await settle(150); B.session.clashNow(); ok(one && B.cell('A2') === 'of A' && lost.filter((x) => x === 'of B').length === 2, 'two wrote in one place, the room has gone: the one whose words do not stand is told of both', { one, at: B.cell('A2'), lost }); B.set('A2', 'on purpose'); await settle(200); O.session.clashNow(); lost.length = 0; O.set('A2', 'on purpose too'); await until(() => B.cell('A2') === 'on purpose too', 2000); O.session.shipSnapshot(); await settle(200); B.session.clashNow(); ok(!lost.length, '…and not of what is written over on purpose afterwards', lost); end(O, B) }
// …nor of what is written over on purpose after it was live and stopped again; and of a cell in a sheet that was replaced meanwhile they are
{ const [, A, B] = await pair(), lost: any[] = []; B.session.onClash = (l: any[]) => lost.push(...l.map((x) => x.yours)); stop(A); A.set('Z9', 1); const O: any = new Win(copy(A.file())); end(A); await start(O); B.set('A2', 'seen'); await until(() => O.cell('A2') === 'seen', 3000); stop(O); O.set('A2', 'on purpose'); const P: any = new Win(copy(O.file())); end(O); await start(P)
  const one = await until(() => B.cell('A2') === 'on purpose', 3000); await settle(100); B.session.clashNow(); ok(one && !lost.length, 'live, stopped again, and written over what was seen: nobody is told', { one, lost })
  stop(P); for (const v of [1, 2, 3, 4]) P.set('Z9', v); P.commit({ op: 'setSheet', id: 'g', sheet: { id: 'g', name: 'Sheet', kind: 'canvas', cells: {} } }); B.set('B2', 'not heard'); await settle(150); const Q: any = new Win(copy(P.file())); end(P); await start(Q); const two = await until(() => Q.see() === B.see(), 3000); await settle(100); B.session.clashNow(); ok(two && (B.cell('B2') === 'not heard' || lost.includes('not heard')), '“Start from scratch” while stopped, closed and opened: who had written there is told', { two, lost, b2: B.cell('B2') }); end(Q, B) }
// an earlier version put back while it was stopped is for everybody too, once it is live again
{ const [, A, B] = await pair(), v = copy(A.doc); A.set('B1', 'before'); await settle(80); stop(A); const ops = A.session.planVersion({ ...v, collab: copy(A.doc.collab) }); A.session.restore(ops, { at: 5 }); A.set('B2', 'after it'); const f = copy(A.file()), told: any[] = []; B.session.onVersion = (x: any) => told.push(x); localStorage.removeItem('bento-dash-versions-told'); end(A); const O: any = new Win(f); await start(O)
  ok(await until(() => has([O, B], { B1: undefined, B2: 'after it' }) && O.see() === B.see(), 5000) && O.session.onceShared && told.length === 1 && told[0].at === 5, 'a version put back while it was stopped, saved, closed, opened, and live: both have it, and the other is told once who did it', see([O, B], ['B1', 'B2'])); end(O, B) }

console.log('“Save as new workbook…”')
{ const [, A, B] = await pair(); A.set('B1', 'before'); await settle(200); A.leave(); A.store.replaceDoc({ ...duplicateWorkbook(A.doc, `new-${Date.now()}`), collab: { ...await online.mintCollab(), room: `wss://relay.test/${Math.random().toString(36).slice(2)}` } }); A.set('B2', 'after'); await settle(300)
  ok(has([B], { B1: 'before', B2: undefined }) && has([A], { B1: 'before', B2: 'after' }), 'what was typed before is in both workbooks, what is typed after only in the new one', see([A, B], ['B1', 'B2']))
  await start(A); const C: any = new Win(copy(A.file())).join(); C.set('B3', 'theirs'); ok(await until(() => has([A, C], { B1: 'before', B2: 'after', B3: 'theirs' }) && A.see() === C.see(), 5000) && !B.cell('B3'), 'shared, somebody who gets its file has all of it and works along', see([A, C, B], ['B1', 'B2', 'B3'])); end(A, B, C) }

console.log('“Reset access…”')
{ const [, A, B] = await pair(); A.leave(); A.set('B1', 'before'); await online.rotateKeys(A.session, A.store); A.doc.collab.room = A.doc.collab.room.replace(/^wss?:\/\/[^/]+/, 'wss://relay.test'); A.set('B2', 'after'); await start(A); const C: any = new Win(copy(A.file())).join(); await open(C); C.set('B3', 'theirs'); A.set('B4', 'later')
  ok(await until(() => has([A, C], { B1: 'before', B2: 'after', B3: 'theirs', B4: 'later' }) && A.see() === C.see(), 5000), 'typed away from the room before, and after: whoever gets a file saved since has both', see([A, C], ['B1', 'B2', 'B3', 'B4'])); ok(has([B], { B1: undefined, B2: undefined }), '…and who has a copy from before gets none of it', see([B], ['B1', 'B2'])); end(A, B, C) }

console.log('copies that are handed out')
{ const [F, A, B] = await pair(); A.leave(); A.set('B1', 'not sent yet'); const d = await inviteCopy(A.doc); A.session.stampInto(d, { edits: false }); const G: any = new Win(copy(d)).join(); await open(G); G.set('B2', 'theirs'); await settle(300); A.join(); await open(A); A.set('B3', 'after')
  const want = { B1: 'not sent yet', B2: 'theirs', B3: 'after' }; ok(await until(() => has([A, B, G], want) && A.see() === B.see() && G.see() === B.see(), 5000), 'an invitation made while away: whoever has it, the one who made it and a third have what each typed', see([A, B, G], Object.keys(want)))
  const v = readerCopy(A.doc); A.session.stampInto(v); const R: any = new Win(copy(v)).join(); await until(() => R.tr.status === 'open', 3000); A.set('B4', 'later'); ok(await until(() => has([R], { ...want, B4: 'later' }), 5000), 'a view-only copy shows what was typed before it was made, and what is typed after', see([R], [...Object.keys(want), 'B4'])); void F; end(A, B, G, R) }
{ const [, A, B] = await pair(); A.set('B1', 'before'); await settle(200); const d = { ...copy(A.doc), template: true }; forkTemplate(d); const T: any = new Win(d); T.set('B2', 'in the new one'); A.set('B3', 'after'); ok(await until(() => has([B], { B1: 'before', B3: 'after', B2: undefined }), 3000) && T.cell('B1') === 'before' && !T.cell('B3') && !T.doc.collab?.on && T.doc.docId !== A.doc.docId, 'a template made of a shared workbook: what is typed in a workbook from it goes to nobody, and the shared one goes on', see([A, B, T], ['B1', 'B2', 'B3'])); end(A, B, T) }

console.log('a sheet is imported')
{ const [, A, B] = await pair(); A.leave(); A.set('B1', 'before'); const sheet = { id: 'imp', name: 'Grid', kind: 'canvas', cells: { A1: { v: 'imported' }, A2: { f: 'A1' } } }; for (const p of importPatches(A.doc, [sheet])) A.store.commit(p); const id = A.doc.sheets.find((s: any) => s.cells?.A1?.v === 'imported')?.id; A.store.commit({ op: 'setCanvasCells', sheet: id, cells: { B1: { v: 'in it' } } }); A.set('B2', 'after'); B.set('C1', 'meanwhile'); A.join()
  const it = (w: any): any => w.doc.sheets.find((s: any) => s.id === id)?.cells; ok(await until(() => has([A, B], { B1: 'before', B2: 'after', C1: 'meanwhile' }) && it(B)?.B1?.v === 'in it' && A.see() === B.see(), 5000), 'away from the room, with typing before, in it and after: both have all of it', [see([A, B], ['B1', 'B2', 'C1']), it(B)]); end(A, B) }

console.log('the same file, open twice')
for (const tabs of [true, false]) { local.tabs = tabs; const [, A, B] = await pair(), f = copy(A.file()); end(A); const X: any = new Win(copy(f)), Y: any = new Win(copy(f)); await settle(60); X.set('B1', 'in one'); await settle(30); Y.set('B2', 'in the other'); await settle(30); X.set('B3', 'in one again'); await settle(60); const fx = copy(X.file()), fy = copy(Y.file()); end(X, Y); local.tabs = false
  // (on one computer the windows hear each other, and the last to save writes over the file; elsewhere they are two files)
  const O: any = new Win(fy).join(), P: any = tabs ? null : new Win(fx).join(), l = [O, B, ...(P ? [P] : [])], want = { B1: 'in one', B2: 'in the other', B3: 'in one again' }; await open(O); O.set('B4', 'after')
  ok(await until(() => has(l, { ...want, B4: 'after' }) && l.every((w) => w.see() === B.see()), 5000), tabs ? 'in one browser, away from the room, saved by both into one file: all that was typed in either is there for everybody' : 'on two computers, each with its own file since: the same', see(l, [...Object.keys(want), 'B4'])); end(...l) }

console.log('an earlier version is put back, or content is pasted')
{ // (as about.ts and recovery.ts `versionForAll` do it)
  const back = (w: any, v: any, at: number | null = 5): any => { const ops = w.session.planVersion({ ...copy(v), collab: copy(w.doc.collab), docId: w.doc.docId }); const undo = ops && w.session.restore(ops, { at }); elsewhere(); return undo }, t = (w: any): any => w.doc.sheets.find((s: any) => s.id === 't'), g = 'g', row = (w: any, at: number): void => w.commit({ op: 'insertRows', sheet: 't', rids: [900], at: [at], values: { a: ['new'] } })
  // (this browser notes what it has told; the other person has another one)
  const bare = (x: string): string => x.replace(/"nextRid":\d+,?/g, '') // (the number of the next row only ever grows)
  const elsewhere = (): void => localStorage.removeItem('bento-dash-versions-told')
  const CASES: Array<[string, (a: any, b: any) => void, (a: any, b: any) => void]> = [
    ['cells', () => {}, (a, b) => { a.set('A2', 'mine'); b.set('B2', 'theirs') }],
    ['rows and a column', () => {}, (a, b) => { row(a, 1); b.commit({ op: 'removeColumn', sheet: 't', col: 'c' }); b.commit({ op: 'deleteRows', sheet: 't', rids: [3] }) }],
    ['a dataset deleted', () => {}, (_a, b) => b.commit({ op: 'setSheet', id: 't' })],
    ['a sheet added', () => {}, (a) => a.commit({ op: 'setSheet', id: 'n', sheet: { id: 'n', name: 'New', kind: 'canvas', cells: { A1: { v: 1 } } } })],
    ['a row put into the spreadsheet', () => {}, (a) => { a.commit({ op: 'shiftCanvas', sheet: g, axis: 'row', at: 0, count: 1 }); a.set('A1', 'top') }],
    ['a row that is only in the version', (a) => row(a, 1), (a) => a.commit({ op: 'deleteRows', sheet: 't', rids: [900] })],
    ['an empty cell filled in, and its row deleted', (a) => a.commit({ op: 'setCells', sheet: 't', col: 'c', rids: [4], v: [null] }), (a, b) => { b.commit({ op: 'setCells', sheet: 't', col: 'c', rids: [4], v: ['44'] }); a.commit({ op: 'deleteRows', sheet: 't', rids: [4] }) }],
    ['a type changed', () => {}, (_a, b) => b.commit({ op: 'setColumn', sheet: 't', col: 'b', patch: { type: 'text' } })]]
  for (const away of [false, true]) for (const [what, first, since] of CASES) {
    const [, A, B] = await pair(), told: any[] = []; B.session.onVersion = (v: any) => told.push(v); first(A, B); await settle(150); const v = copy(A.doc); since(A, B); await settle(200); if (away) A.leave(); A.set('C4', 'before'); const mid = A.see(), undo = back(A, v), cells = (): unknown => [A.cell('A1'), A.cell('A2') ?? null, A.cell('B2') ?? null, t(A) && [t(A).columns.map((c: any) => c.id).join(), t(A).columns[1].type, t(A).rids.reduce((n: number, [, k]: any) => n + k, 0)], A.doc.sheets.length], now = cells(); A.set('C5', 'after'); if (away) A.join()
    const w: any = v.sheets.find((s: any) => s.id === 't'), want = ['base', null, null, [w.columns.map((c: any) => c.id).join(), w.columns[1].type, w.rids.reduce((n: number, [, k]: any) => n + k, 0)], v.sheets.length]
    const both = await until(() => A.cell('C5') === 'after' && B.cell('C5') === 'after' && A.see() === B.see(), 4000), gone = !B.cell('C4'); A.set('C5', null); const un = undo?.(), again = await until(() => A.see() === B.see() && bare(A.see()) === bare(mid), 3000)
    ok(both && gone && JSON.stringify(now) === JSON.stringify(want) && told.filter((x) => !x.undone).length === 1 && told[0].at === 5 && un && again, `${what}, ${away ? 'away from the room' : 'live'}: everybody has the version and what is typed after it, is told once who did it, and Undo restore gives everybody back what was there`, { both, gone, now, want, told, un, again }); end(A, B) }
  // the one who puts it back is told of nothing that they took back themselves; the others hear once of it and once of its undo
  for (const away of [false, true]) { const [, A, B] = await pair(), v = copy(A.doc), clashed: any[] = [], told: any[] = []; A.session.onClash = (l: any[]) => clashed.push(...l); A.set('A2', 'mine'); A.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [1], v: ['mine'] }); await settle(200); const old = copy(B.file()); B.session.onVersion = (x: any) => told.push(x)
    if (away) A.leave(); const undo = back(A, v); await settle(200); if (!away) A.leave(); A.join(); await open(A, B); await settle(200); A.session.clashNow(); undo(); elsewhere(); await settle(3200)
    ok(!clashed.length && told.map((x) => x.undone).join() === 'false,true' && A.cell('A2') === 'mine' && A.see() === B.see(), `put back ${away ? 'away from the room' : 'live, and the connection lost after it'}: who did it is told of nothing, the others that it was done and that it was undone`, { clashed, told })
    const again: any[] = [], O: any = new Win(old); O.session.onVersion = (x: any) => again.push(x); O.join(); await until(() => O.see() === B.see(), 3000); await settle(60); const n = again.length, P: any = new Win(old); P.session.onVersion = (x: any) => again.push(x); P.join(); await until(() => P.see() === B.see(), 3000); await settle(60); ok(O.see() === B.see() && P.see() === B.see() && again.length === n && n <= 1, '…an older file opened twice in one browser says it at most once', again); end(A, B, O, P) }
  // what they had not heard of, and what they had
  for (const hour of [false, true]) { const [, A, B] = await pair(), real = Date.now; const v = copy(A.doc); B.set('A2', 'heard'); B.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [1], v: ['heard'] }); await settle(200); A.leave(); const lost: any[] = []; B.session.onClash = (l: any[]) => lost.push(...l)
    A.set('D9', 1); A.set('D9', null); B.set('E1', 'elsewhere'); B.set('A2', 'not heard'); B.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [1], v: ['not heard'] }); if (hour) Date.now = () => real() + 3_600_000; back(A, v); A.join(); await until(() => A.cell('E1') === 'elsewhere' && A.see() === B.see(), 4000); B.session.clashNow(); Date.now = real
    const at = [B.cell('A2') ?? null, (() => { const d = t(B).data.a; return d.enc === 'dict' ? d.dict[d.idx[0]] : d.v[0] })()], said = (k: string): boolean => lost.some((x) => x.yours === 'not heard' && (k === 'g' ? x.key : x.col)); ok(A.see() === B.see() && B.cell('E1') === 'elsewhere' && (at[0] === 'not heard' || said('g')) && (at[1] === 'not heard' || said('t')) && !lost.some((x) => x.yours === 'heard'), `what a colleague typed that was not heard of${hour ? ', an hour ago' : ''} stands, or they are told and can put it back; what was heard of is taken back; what the version does not differ in stays`, { at, lost, e: B.cell('E1'), same: A.see() === B.see() }); end(A, B) }
  // a column that somebody deletes and the version brings back, with something in it that they had not heard of (its cells come along with it: clash.ts)
  { const [, A, B] = await pair(), v = copy(A.doc), lost: any[] = []; B.session.onClash = (l: any[]) => lost.push(...l); A.leave(); B.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [1], v: ['not heard'] }); A.commit({ op: 'removeColumn', sheet: 't', col: 'a' }); back(A, v); A.join(); await until(() => A.see() === B.see(), 4000); await settle(100); B.session.clashNow()
    const d = t(B).data.a, is = d && (d.enc === 'dict' ? d.dict[d.idx[0]] : d.v[0]); ok(A.see() === B.see() && d && (is === 'not heard' || lost.some((x) => x.yours === 'not heard' && x.col === 'a')), 'what a colleague typed into a column that was deleted and came back with the version stands, or they are told', { is, lost }); end(A, B) }
}

console.log('“Start from scratch…”')
for (const away of [false, true]) { // (as main.ts does it: the sheet on screen is replaced, the others go)
  const [, A, B] = await pair(), lost: any[] = []; B.session.onClash = (l: any[]) => lost.push(...l.map((x) => x.yours)); B.session.onTaken = (x: any) => lost.push(...x.said); A.set('B1', 'before'); B.set('C1', 'heard'); await settle(200); if (away) A.leave()
  B.set('C2', 'not heard'); B.commit({ op: 'setCells', sheet: 't', col: 'a', rids: [1], v: ['nor this'] }); if (!away) await settle(200)
  A.store.commit([{ op: 'setSheet', id: 'g', sheet: { id: 'g', name: 'Sheet', kind: 'canvas', cells: {} } }, { op: 'setSheet', id: 't', sheet: undefined }]); A.set('A1', 'after'); if (away) A.join()
  const one = await until(() => A.see() === B.see() && B.cell('A1') === 'after' && !B.cell('B1'), 5000); await settle(700); B.session.clashNow(); const told = !away || ['not heard', 'nor this'].every((x) => lost.includes(x) || JSON.stringify(B.doc.sheets).includes(x))
  ok(one && told, `${away ? 'away from the room' : 'live'}: everybody has the empty workbook and what is typed in it${away ? ', and who had written there meanwhile is told' : ''}`, { one, lost, b: B.doc.sheets }); const refused: number[] = []; A.session.onRefused = () => refused.push(1); const stands = B.cell('C2'); A.store.undo(); A.store.undo(); await settle(300); await until(() => A.see() === B.see(), 3000)
  ok(A.see() === B.see() && (away && stands ? refused.length > 0 && has([A, B], { C2: 'not heard' }) : has([A, B], { B1: 'before', C1: 'heard' }) && A.doc.sheets.length === 2), `…undone: both have it all again${away ? ', or it is refused, and said, as somebody has written in it' : ''}`, see([A, B], ['B1', 'C1', 'C2'])); end(A, B) }

console.log('another workbook is dropped on the window')
{ const [, A, B] = await pair(), [, C, D] = await pair(); D.set('C1', 'theirs'); await settle(200); const f = copy(C.file()); end(C); A.set('B1', 'before'); await settle(100); A.store.replaceDoc(f); A.tr = null; await start(A); A.set('B2', 'after'); B.set('B3', 'in the first')
  ok(await until(() => has([A, D], { B2: 'after', C1: 'theirs' }) && has([B], { B1: 'before', B3: 'in the first' }), 5000) && !B.cell('B2') && !A.cell('B1') && !A.cell('B3') && A.see() === D.see(), 'what was typed just before is with the others of the first one, what is typed after with those of the second, and nothing crosses', see([A, B, D], ['B1', 'B2', 'B3', 'C1'])); end(A, B, D) }

console.log('a password is set, and removed')
{ const kernel = await import('../kernel/src/save.ts') as any, [, A, B] = await pair(), through = async (w: any, pw: string | null): Promise<any> => { const text = await kernel.encodeDocBody(w.file()); return JSON.parse(pw ? await kernel.decryptEnvelope(JSON.parse(text), pw) : text) }
  A.leave(); A.set('B1', 'before'); kernel.setEncryptionPassword('pw'); A.set('B2', 'with it'); const f = await through(A, 'pw'); end(A); const O: any = new Win(f); O.set('B3', 'opened'); kernel.setEncryptionPassword(null); O.set('B4', 'without'); const h = await through(O, null); end(O); B.set('C1', 'meanwhile')
  const P: any = new Win(h).join(); await open(P); P.set('B5', 'after'); const want = { B1: 'before', B2: 'with it', B3: 'opened', B4: 'without', B5: 'after', C1: 'meanwhile' }; ok(await until(() => has([P, B], want) && P.see() === B.see(), 5000), 'typed away from the room before and after, through a file with it and one without: everybody has all of it', see([P, B], Object.keys(want))); end(P, B) }

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
