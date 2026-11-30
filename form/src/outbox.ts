// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The outbox: responses that are sealed and waiting to be sent, kept so a
// respondent who submits offline (or to a relay that is busy) does not lose
// the answer. Pure: storage and sending are both handed in.
//
// DORMANT, like box.ts: nothing in the app imports this module yet.
//
// Rules this module holds:
//
//   1. CIPHERTEXT ONLY. add() takes a sealed envelope and stores exactly its
//      seven fields; an object carrying anything else is refused, so an
//      answer in the clear cannot reach storage through here.
//   2. BOUNDED. At most MAX_QUEUED envelopes and MAX_BYTES of stored text per
//      form; a full outbox refuses the newcomer and keeps what it has.
//   3. STORAGE IS UNTRUSTED. Whatever comes back from get() is parsed
//      defensively; a damaged record reads as an empty outbox, never a throw.
//   4. A RESPONSE LEAVES ONLY WHEN ITS FATE IS KNOWN: accepted, or refused
//      for a reason that waiting cannot change. Every other answer keeps it
//      queued, and what was permanently refused is handed back to the caller
//      so the respondent can still send it another way.

import { readEnvelopes } from './seal.ts'
import type { Envelope } from './contract.ts'
import type { PostResult, PostWhy } from './box.ts'

export const MAX_QUEUED = 200
export const MAX_BYTES = 2 * 1024 * 1024

/** What the app passes kernel storage as, and the rig a Map. */
export interface OutboxStorage {
  get(key: string): string | null
  set(key: string, value: string): void
}

export interface Queued { id: string; env: Envelope }

export type AddResult = { ok: true; id: string; added: boolean } | { ok: false; why: 'not-envelope' | 'full' | 'storage' }

export interface Outbox {
  /** `added: false` = this envelope was already waiting. */
  add(env: Envelope): AddResult
  list(): Queued[]
  /** false when there was nothing by that id, or storage refused the write. */
  remove(id: string): boolean
}

export const outboxKey = (docId: string): string => `bento-form-outbox:${docId}`

/** Exactly one envelope, rebuilt from its own JSON so nothing rides along. */
function clean(env: unknown): Envelope | null {
  try {
    const text = JSON.stringify(env)
    if (typeof text !== 'string' || text[0] !== '{') return null
    const found = readEnvelopes(text)
    return found.length === 1 ? found[0] : null
  } catch {
    return null
  }
}

/** An envelope's id here: its iv and the end of its ciphertext (the GCM tag),
 *  both random per envelope. */
const idOf = (env: Envelope): string => `${env.iv}.${env.ct.slice(-22)}`

/** The outbox of one form, over `storage`. */
export function openOutbox(storage: OutboxStorage, docId: string): Outbox {
  const key = outboxKey(docId)

  const read = (): Envelope[] => {
    try {
      const text = storage.get(key)
      if (typeof text !== 'string' || text.length > MAX_BYTES) return []
      const raw: unknown = JSON.parse(text)
      if (!raw || typeof raw !== 'object' || !Array.isArray((raw as { q?: unknown }).q)) return []
      const out: Envelope[] = []
      for (const v of (raw as { q: unknown[] }).q) {
        const env = clean(v)
        // another form's envelope does not belong in this form's outbox
        if (env && env.form === docId && out.length < MAX_QUEUED) out.push(env)
      }
      return out
    } catch {
      return []
    }
  }

  const write = (q: Envelope[]): boolean => {
    try {
      storage.set(key, JSON.stringify({ v: 1, q }))
      return true
    } catch {
      return false
    }
  }

  return {
    add(env) {
      const e = clean(env)
      if (!e || e.form !== docId) return { ok: false, why: 'not-envelope' }
      const q = read()
      const id = idOf(e)
      if (q.some((x) => x.ct === e.ct || idOf(x) === id)) return { ok: true, id, added: false }
      if (q.length >= MAX_QUEUED) return { ok: false, why: 'full' }
      q.push(e)
      if (JSON.stringify({ v: 1, q }).length > MAX_BYTES) return { ok: false, why: 'full' }
      return write(q) ? { ok: true, id, added: true } : { ok: false, why: 'storage' }
    },
    list() {
      return read().map((env) => ({ id: idOf(env), env }))
    },
    remove(id) {
      const q = read()
      const rest = q.filter((x) => idOf(x) !== id)
      return rest.length !== q.length && write(rest)
    },
  }
}

/** Refusals that no amount of waiting changes. */
const PERMANENT: readonly PostWhy[] = ['closed', 'too-large', 'no-box']

export interface FlushReport {
  sent: number
  /** removed from the outbox and NOT delivered: the caller must tell the
   *  respondent and offer the envelope another way (a file, a code) */
  refused: { id: string; env: Envelope; why: PostWhy }[]
  /** still waiting */
  kept: number
  /** the temporary refusal that ended this pass early, if one did */
  stopped?: PostWhy
}

/**
 * Send what is waiting, oldest first. An accepted envelope is removed; a
 * permanently refused one ('closed', 'too-large', 'no-box') is removed and
 * reported; any other refusal keeps it queued and ends the pass, because the
 * relay that just said "busy", "full" or nothing at all will say it again.
 * A `send` that throws counts as 'network'.
 */
export async function flush(outbox: Outbox, send: (env: Envelope) => Promise<PostResult>): Promise<FlushReport> {
  const report: FlushReport = { sent: 0, refused: [], kept: 0 }
  for (const { id, env } of outbox.list()) {
    let r: PostResult
    try { r = await send(env) } catch { r = { ok: false, why: 'network' } }
    if (r.ok) {
      outbox.remove(id)
      report.sent++
    } else if (PERMANENT.includes(r.why)) {
      outbox.remove(id)
      report.refused.push({ id, env, why: r.why })
    } else {
      report.stopped = r.why
      break
    }
  }
  report.kept = outbox.list().length
  return report
}
