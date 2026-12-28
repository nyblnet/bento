// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// The owner's side of `check` and `restore` (backup.mjs is the command): what
// the bucket holds, which version of each object counts, what a restore would
// write, and why. It contacts the bucket and, with --go, the directory.
//
// WHICH VERSION COUNTS. A version counts when it is whole, signed by a listed
// signing key, and reached the PROVIDER no later than that key's last day (its
// own time says nothing: whoever has an old key can write any). Of those, the
// highest number is the newest, whatever arrived last. A number that jumps far
// above the one before it is not followed (JUMP): the directory counts by ones,
// so somebody else wrote it. It is shown, and --follow <name> takes it.
//
// THE LOG IS ALWAYS THE NEWEST, whatever day the accounts come from: a second
// history must never exist. Its lines must give every checkpoint that was ever
// signed and is known here, the one the owner kept (--seen) included.
//
// AN ACCOUNT is held against the log's lines about it (judge). `ahead` copies,
// of changes that never happened, are passed over when the log shows that.

import { buildRip, parseRdel, parseRip, parseRos } from '../../kernel/src/roster.ts'
import { b64uDec } from '../../kernel/src/statements.ts'
import { openObject, readHeader, readOpen } from './src/backupseal.js'
import { buildLeaf, commitOf, leafHash, leafSalt, LOG_LIMITS, MerkleStore, noteHolds, parseLeaf, parseVkey, ZERO_IDX } from './src/rosterlog.js'

const DAY = 86_400_000
/** More than this between two versions that follow each other is no counting by ones (a tried write takes a number too: one a minute, for weeks). */
export const JUMP = 100_000
/** The signed time and the provider's may differ by this. */
export const DRIFT_MS = DAY

const iso = (t) => new Date(t).toISOString().slice(0, 16).replace('T', ' ')

/**
 * Every version in the bucket: Map name → { good: [{ n, at, arrived, id, by, open, bytes }] highest first, bad: [{ id, arrived, why }],
 * jumps: [n], current: the version the provider keeps for good }. Needs no offline key.
 */
export async function readBucket(bucket, signers, { follow = [] } = {}) {
  const out = new Map(), pubs = signers.map((s) => s.pub), last = new Map(signers.map((s) => [s.pub, s.last ?? Infinity]))
  const all = await bucket.versions()
  const one = async (v) => {
    const e = out.get(v.name) ?? { good: [], bad: [], jumps: [], current: null }
    out.set(v.name, e)
    let h
    try {
      const bytes = await bucket.read(v.name, v.id)
      h = await readHeader(bytes, pubs, v.name)
      if (v.at > last.get(h.by)) throw new Error('signed by a key that no longer counted when it arrived')
      e.good.push({ n: h.n, at: h.at, arrived: v.at, id: v.id, by: h.by, open: h.open === true, h, bytes })
    } catch (x) { if (x.status) throw x; e.bad.push({ id: v.id, arrived: v.at, why: x.message }) }
    if (v.latest) e.current = { id: v.id, n: h?.n ?? null }
  }
  for (let i = 0; i < all.length; i += 8) await Promise.all(all.slice(i, i + 8).map(one))
  for (const [name, e] of out) {
    e.good.sort((a, b) => a.n - b.n)
    const cut = follow.includes(name) ? -1 : e.good.findIndex((v, i) => i > 0 && v.n - e.good[i - 1].n > JUMP)
    if (cut > 0) e.jumps = e.good.splice(cut).map((v) => v.n)
    e.good.reverse()
  }
  return out
}

/** `check`: rows { state: 'ok' | 'FAIL' | 'WARN', text } about a bucket readBucket read. Without the offline key. */
export function checkRows(bucket, now) {
  const rows = [], add = (state, text) => rows.push({ state, text })
  const some = (l) => l.slice(0, 5).join(', ') + (l.length > 5 ? ` and ${l.length - 5} more` : '')
  const bad = [], stale = [], jumps = [], drift = [], over = []
  for (const [name, e] of bucket) {
    const id = name.slice(0, 8)
    // rubbish that a good version has replaced is told, and runs out like any other
    if (e.bad.length) (e.good.length && e.current?.id === e.good[0].id ? over : bad).push(`${id} (${e.bad.length}, ${iso(Math.max(...e.bad.map((b) => b.arrived)))}: ${e.bad[0].why})`)
    if (e.jumps.length) jumps.push(`${id} (${e.good[0].n} to ${e.jumps[0]})`)
    else if (!e.good.length || e.current?.id !== e.good[0].id) stale.push(id)
    for (const v of e.good) if (Math.abs(v.at - v.arrived) > DRIFT_MS) drift.push(`${id} (${iso(v.at)}, arrived ${iso(v.arrived)})`)
  }
  add(bad.length ? 'FAIL' : 'ok', `every version is whole and signed by the directory${bad.length ? `, but not: ${some(bad)}` : ''}`)
  if (over.length) add('WARN', `not by the directory, and replaced since: ${some(over)}. Somebody else may hold the writing key`)
  add(stale.length ? 'FAIL' : 'ok', `the version the provider keeps for good is the newest one${stale.length ? `, but not of: ${some(stale)}. It mends itself at the next write; a new BACKUP_EPOCH writes everything at once` : ''}`)
  add(jumps.length ? 'FAIL' : 'ok', `numbers count on by ones${jumps.length ? `, but jump: ${some(jumps)}. Somebody else may hold the writing and signing keys` : ''}`)
  add(drift.length ? 'WARN' : 'ok', `the directory's clock and the provider's agree to a day${drift.length ? `, but not for: ${some(drift)}` : ''}`)
  const parts = [...bucket.values()].flatMap((e) => (e.good[0]?.open ? [{ v: e.good[0], c: readOpen(e.good[0].bytes, e.good[0].h) }] : []))
  const newest = Math.max(...parts.map((p) => p.v.n)), list = parts.filter((p) => p.v.n === newest)
  if (!list.length || list.length !== list[0].c.parts) { add('FAIL', 'there is no whole list of what there should be'); return rows }
  const at = list[0].v.at, lost = [], old = [], above = []
  for (const [name, n] of list.flatMap((p) => p.c.objects)) {
    const e = bucket.get(name)
    if (!e?.good.length) lost.push(name.slice(0, 8)); else if (e.good[0].n < n) old.push(name.slice(0, 8))
    // newer than the list, yet there before it was made; or far above it: the directory did not write that
    else if (e.good[0].n > n && (e.good[0].arrived < at - 3_600_000 || e.good[0].n - n > JUMP)) above.push(`${name.slice(0, 8)} (${e.good[0].n}, the list says ${n})`)
  }
  add(lost.length ? 'FAIL' : 'ok', `every object of the directory's list is there (${list.flatMap((p) => p.c.objects).length}, list of ${iso(at)})${lost.length ? `, but not: ${some(lost)}` : ''}`)
  add(old.length ? 'FAIL' : 'ok', `and as new as the list says${old.length ? `, but not: ${some(old)}` : ''}`)
  add(above.length ? 'FAIL' : 'ok', `and no newer than the directory wrote it${above.length ? `, but: ${some(above)}. Somebody else may hold the writing and signing keys` : ''}`)
  add(now - at > 2 * DAY ? 'FAIL' : 'ok', `the list is at most two days old (${iso(at)})`)
  return rows
}

/** An in-memory tree over lines, for the roots of any size. */
async function treeOf(leaves) {
  const m = new Map(), t = new MerkleStore({ get: async (k) => m.get(k), put: async (k, v) => { m.set(k, v) } })
  for (const [i, l] of leaves.entries()) await t.append(i, await leafHash(new TextEncoder().encode(l)))
  return t
}

/** The log from its objects, each a list of versions with `value`; throws (STOP) when it is not the one history. */
export async function restoreLog(runs, notes, seen) {
  const at = new Map() // index → { n, leaf }: of two objects with a line, the one written later
  for (const { n, value } of runs) for (const [i, leaf] of value.leaves.entries()) if (!((at.get(value.from + i)?.n ?? 0) > n)) at.set(value.from + i, { n, leaf })
  const leaves = []
  while (at.has(leaves.length)) leaves.push(at.get(leaves.length).leaf)
  if (!leaves.length) throw new Error('STOP: the backup holds no roster log')
  if (!leaves.every((l) => parseLeaf(l))) throw new Error('STOP: a line of the log does not read')
  const { genesis, vkey } = runs[0].value, v = await parseVkey(vkey), origin = genesis?.split('\n')
  if (!v || !origin) throw new Error('STOP: the log does not say whose it is')
  const all = new Map(), say = (note) => { const z = Number(String(note).split('\n')[1]); if (Number.isSafeInteger(z) && z > 0) { if (!(all.get(z)?.length > note.length)) all.set(z, note) } else throw new Error('STOP: a checkpoint does not read') }
  for (const r of runs) for (const [, note] of r.value.notes) say(note)
  for (const n of notes) say(n)
  const key = { origin: String(notes[0] ?? [...all.values()][0] ?? seen ?? '').split('\n')[0], keyName: v.name, keyId: v.keyId, pub: v.pub }
  if (seen) {
    const z = Number(seen.split('\n')[1])
    if (!(z <= leaves.length)) throw new Error(`STOP: a checkpoint over ${z} lines was published, and the backup has ${leaves.length}. This log cannot go on: README, "When the log is lost"`)
    say(seen)
  }
  const tree = await treeOf(leaves), kept = [...all].sort(([a], [b]) => a - b)
  for (const [z, note] of kept) {
    if (z > leaves.length) throw new Error(`STOP: a checkpoint over ${z} lines was signed, and the backup has ${leaves.length}`)
    if (!(await noteHolds(key, z, await tree.root(z), note))) throw new Error(`STOP: the lines do not give the checkpoint over ${z} lines: this is not the log that was published`)
  }
  return { leaves, genesis, vkey, notes: kept, published: kept.at(-1)?.[0] ?? 0 }
}

/**
 * One account's state against the log's lines `L` (index → parsed line, by account). Answers
 *   { use: false, why }            this copy shows a change that never happened: take the one before it
 *   { use: true, add, locked, dropped, note }   `add`: lines the log lost since its last checkpoint; `locked`: the times of later
 *                                  changes, or null; `dropped`: the waiting change is not restored
 */
export async function judge(state, lines, { published, publishedAt }) {
  const idx = state.vrf?.idx, salt = typeof state.logSalt === 'string' ? b64uDec(state.logSalt) : null
  const mine = idx ? lines.get(idx) ?? [] : []
  const own = async (T, t1, t2, payload) => buildLeaf({ T, idx, t1, t2, commit: await commitOf(await leafSalt(salt, payload), payload) })
  const has = (text) => mine.find((l) => l.text === text)
  // a line the log does not have: lost with what came after the last checkpoint, or never there
  const fresh = (at) => at >= publishedAt - LOG_LIMITS.SKEW_MS
  const add = []

  if (!state.head) {
    if (!state.rdel) return { use: true, add, locked: null, dropped: false }
    const { text, rlSalt, rlIdx } = state.rdel, { requestedAt: from, deletedAt: at } = parseRdel(text).value
    const d = buildLeaf({ T: 'd', idx: rlIdx, t1: from, t2: at, commit: await commitOf(b64uDec(rlSalt), text) })
    if ((lines.get(rlIdx) ?? []).some((l) => l.text === d)) return { use: true, add, locked: null, dropped: false }
    // before the last checkpoint and not in the log: it was only on its way (backup.js), and the account still waits for it
    return fresh(at) ? { use: true, add: [d], locked: null, dropped: false } : { use: false, why: 'a deletion the log never took' }
  }
  if (!idx || !salt) return { use: false, why: 'a copy without its log index' }

  // a deletion the log took, and no record of it: never brought back as an account
  if (mine.some((l) => l.T === 'd')) return { use: true, add, locked: null, dropped: false, deleted: true }

  const links = Object.keys(state).filter((k) => k.startsWith('link:')).sort().map((k) => state[k])
  let known = -1
  for (const l of links) {
    const r = parseRip(l.rip).value, text = await own('r', r.requestedAt, r.ripenedAt, l.rip), at = has(text)
    if (at) known = Math.max(known, at.i)
    else if (!fresh(r.ripenedAt)) return { use: false, why: 'a change the log never took' }
    else add.push(text)
  }
  let pend = state.pend && state.pend.mailed === true ? state.pend : null
  // a waiting change that was stopped since
  if (pend) {
    const stops = await Promise.all(['cancel', 'undo', 'remove', 'member'].map(async (w) => commitOf(await leafSalt(salt, `${w}.${state.pend.hash}`), `${w}.${state.pend.hash}`)))
    if (mine.some((l) => l.T === 'v' && stops.includes(l.commit))) pend = null
  }
  const later = []
  if (add.length === 0) for (const l of mine.filter((x) => x.T === 'r' && x.i > known)) {
    // the line of the change that is still waiting here: the object stopped between the log and its storage, and it takes effect again
    if (pend && pend.kind !== 'deletion') {
      const kid = parseRip(links.at(-1).rip).value.kid, auth = pend.kind === 'reset' ? 'r' : pend.kind === 'removal' ? 'x' : 'm'
      const rip = buildRip({ rosHash: pend.hash, requestedAt: l.t1, ripenedAt: l.t2, auth, cause: pend.kind === 'removal' ? pend.cause : null, kid })
      if (l.commit === (await commitOf(await leafSalt(salt, rip), rip))) continue
    }
    // stopped right after it, with no new request between: it did not happen
    const next = mine.filter((x) => x.i > l.i && 'qrv'.includes(x.T)).sort((a, b) => a.i - b.i)[0]
    if (next?.T === 'v') continue
    later.push(l.t2)
  }
  if (pend && later.length === 0) {
    const q = ['member', 'reset', 'removal', 'revert'].map((w) => `${w}.${pend.hash}`).concat(pend.kind === 'deletion' ? [`deletion.${pend.headHash}`] : [])
    let found = false
    for (const p of q) if (has(await own('q', pend.requestedAt, pend.asked ?? pend.ripensAt, p))) found = true
    if (!found) {
      if (fresh(pend.requestedAt)) add.push(await own('q', pend.requestedAt, pend.asked ?? pend.ripensAt, pend.kind === 'deletion' ? `deletion.${pend.headHash}` : `${pend.kind === 'member' ? 'member' : pend.kind}.${pend.hash}`))
      else pend = null
    }
  }
  return { use: true, add, locked: later.length ? later : null, dropped: !!state.pend && !pend }
}

/**
 * The whole plan: what goes into an empty directory. `day` (ms): each
 * account as it was then (its signed time), else the newest.
 */
export async function plan(bucket, priv, signers, { day = Infinity, seen = null } = {}) {
  const pubs = signers.map((s) => s.pub), open = new Map()
  for (const [name, e] of bucket) {
    const versions = []
    for (const v of e.good) if (!v.open) versions.push({ n: v.n, at: v.at, value: (await openObject(v.bytes, pubs, name, priv)).value })
    if (versions.length) open.set(name, versions)
  }
  const of = (kind) => [...open.values()].filter((vs) => vs[0].value.kind === kind)
  const top = (kind) => of(kind).map((vs) => vs[0]).sort((a, b) => b.n - a.n)
  const cp = top('checkpoint')[0]?.value ?? null
  const log = await restoreLog(top('log'), cp?.note ? [cp.note] : [], seen)
  const parsed = log.leaves.map((text, i) => ({ ...parseLeaf(text), text, i })), lines = new Map()
  for (const l of parsed) if (l.idx !== ZERO_IDX) lines.set(l.idx, [...(lines.get(l.idx) ?? []), l])
  // when the last checkpoint was made: no line may be added that claims to be older
  const publishedAt = cp && Number(cp.size) === log.published ? cp.at : Math.max(0, ...parsed.slice(0, log.published).map((l) => l.at))
  const accounts = [], report = [], extra = []
  for (const versions of of('account')) {
    const newest = versions[0], key = newest.value.key
    const first = (st) => st['link:00000000']?.ros
    let pick = versions.filter((v) => v.at <= day)
    // whoever deleted the account stays deleted, and whoever set it up again has the new one, whatever day was asked for
    if (!newest.value.state.head || (pick[0]?.value.state.head && first(pick[0].value.state) !== first(newest.value.state))) pick = versions
    // set up after that day: its oldest copy, never nothing
    if (!pick.length) pick = [...versions].reverse()
    let done = null
    for (const v of pick) {
      const j = await judge(v.value.state, lines, { published: log.published, publishedAt })
      if (!j.use) { report.push({ key, state: 'passed over', why: j.why, n: v.n }); continue }
      done = { v, j }
      break
    }
    if (!done) { report.push({ key, state: 'NOT RESTORED', why: 'no copy agrees with the log' }); continue }
    const { v, j } = done, state = { ...v.value.state }
    if (!Object.keys(state).length) continue // a setup that never happened
    if (j.deleted) { report.push({ key, state: 'deleted', why: 'the log has its deletion, and the record is not in the backup: the address is free' }); continue }
    if (j.dropped || (state.pend && state.pend.mailed !== true)) delete state.pend
    extra.push(...j.add)
    const address = state.head ? (await parseRos(state.head.ros)).value.address : null
    accounts.push({ key, n: newest.n, at: v.at, state, locked: j.locked ? { from: v.at, later: j.locked } : null })
    report.push({ key, address, state: j.locked ? 'LOCKED' : state.head ? 'restored' : state.rdel ? 'deleted' : 'mail stop', from: v.at, ...(j.dropped ? { why: 'its waiting change is dropped' } : {}) })
  }
  const inc = top('incidents')[0], records = inc?.value.records ?? [], vars = inc?.value.vars ?? []
  const have = new Set(log.leaves)
  for (const r of [...records, ...vars]) {
    const text = buildLeaf({ T: 'i', idx: ZERO_IDX, t1: r.issuedAt, commit: await commitOf(new Uint8Array(0), r.inc) })
    if (!have.has(text) && r.issuedAt >= publishedAt - LOG_LIMITS.SKEW_MS) extra.push(text)
  }
  const added = [...new Set(extra)].filter((t) => !have.has(t)).sort((a, b) => parseLeaf(a).at - parseLeaf(b).at)
  const listN = Math.max(0, ...[...bucket.values()].filter((e) => e.good[0]?.open).map((e) => e.good[0].n))
  const logN = Math.max(0, ...top('log').concat(top('checkpoint')).map((v) => v.n))
  return { log: { ...log, leaves: [...log.leaves, ...added], added: added.length, at: publishedAt, n: logN }, accounts, incidents: { records, vars, n: inc?.n ?? 0 }, listN, report }
}
