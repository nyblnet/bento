// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The roster-log configuration every rig that runs the real directory needs,
// from one place. The directory fails CLOSED without it (every countersign
// throws while MIN_COUNTERSIGN_AT is missing or does not read, and every
// change, setup or record that needs a roster-log leaf throws while the log is
// not bound or not configured), so a rig that builds a directory env spreads
// this in first, with the RosterLog class of the directory it runs:
//
//   const env = { ...directoryLogEnv(RosterLog), DIR_KID: 'dir-1', ... }
//
// The keys are TEST keys minted here, per process. TEST_MIN_COUNTERSIGN_AT
// sits before every rig's hand clock (the earliest is 2026-11-09) and before
// the real clock the browser rigs use. The log is one in-memory instance per
// call, with no witness, whose alarm no rig fires (so no checkpoint ever
// excludes a rig's moved clock). `env.ROSTER_LOG` also exposes:
//
//   .store          the log object's storage (a Map)
//   .leaves()       the leaf lines appended so far, genesis first
//   .down           true: every call fails as an unreachable log
//   .refuse         a function (leaf) => true to have the log ANSWER a refusal (400) for that append
//   .afterAppend    a function awaited after an append is taken, before its answer (it may throw: a stop after the
//                   append; or wait: an append still in flight)
//
// The backup is "off" there: every change is only noted as owed, in
// `env.BACKUPS.owed` (storage names).
//
// A rig that models the input gate passes its `outgoing` (run I/O with the
// current object's gate open) as the second argument: the log is another
// object, so a call to it opens the caller's gate, as on the platform, unless
// the caller closed it. The fake state's blockConcurrencyWhile(f) must then run
// f with the gate kept closed; a rig with no gate model runs f().

export const TEST_MIN_COUNTERSIGN_AT = Date.parse('2026-01-01T00:00:00Z')
export const TEST_LOG_ORIGIN = 'id.bento.test/roster-log/v1'

const kp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
const LOG_KEY_JWK = JSON.stringify(await crypto.subtle.exportKey('jwk', kp.privateKey))
const vrf = crypto.getRandomValues(new Uint8Array(32)); vrf[0] &= 0x7f; vrf[31] |= 1 // in [1, q-1]
const VRF_KEY = Buffer.from(vrf).toString('base64url')

/** The env fields a directory under test needs for the roster log's rules, and (given the class) the log itself. */
export function directoryLogEnv(RosterLog, outgoing = (f) => f()) {
  const env = {
    MIN_COUNTERSIGN_AT: String(TEST_MIN_COUNTERSIGN_AT),
    LOG_ORIGIN: TEST_LOG_ORIGIN, LOG_KEY_NAME: TEST_LOG_ORIGIN, LOG_KEY_JWK, VRF_KEY, LOG_WITNESSES: '[]',
    BACKUP: 'off', // nothing is written; the backup itself is test-directory-backup.ts's
  }
  if (RosterLog) env.ROSTER_LOG = logNamespace(RosterLog, { ...env }, outgoing)
  env.BACKUPS = owedList(outgoing)
  return env
}

/** The Backup object as far as a rig that is not about the backup needs it: it takes what is owed (`.owed`, a Set), or not (`.down`). */
function owedList(outgoing) {
  const ns = {
    owed: new Set(), down: false,
    jurisdiction() { return this }, idFromName: (n) => n,
    get: () => ({ fetch: (_u, init) => outgoing(async () => {
      if (ns.down) throw new TypeError('the owed list is down (rig)')
      ns.owed.add(JSON.parse(String(init.body)).key)
      return Response.json({ ok: true })
    }) }),
  }
  return ns
}

function logNamespace(RosterLog, logEnv, outgoing) {
  const store = new Map()
  let alarm = null
  const state = {
    storage: {
      async get(k) { return structuredClone(store.get(k)) },
      async put(k, v) { store.set(k, structuredClone(v)) },
      async delete(k) { for (const x of [].concat(k)) store.delete(x) },
      async list(o) { return new Map([...store].filter(([k]) => !o?.prefix || k.startsWith(o.prefix)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, structuredClone(v)])) },
      async setAlarm(t) { alarm = t },
      async getAlarm() { return alarm },
    },
  }
  const obj = new RosterLog(state, logEnv)
  const ns = {
    store, down: false, afterAppend: null, refuse: null,
    leaves: () => [...store].filter(([k]) => k.startsWith('leaf:')).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, v]) => v),
    jurisdiction() { return this }, idFromName: (n) => n,
    get: () => ({
      fetch: (u, init) => outgoing(async () => {
        if (ns.down) throw new TypeError('the roster log is down (rig)')
        const ask = JSON.parse(String(init?.body ?? '{}'))
        if (ns.refuse && ask.op === 'append' && ns.refuse(ask.leaf)) return Response.json({ error: 'refused' }, { status: 400 })
        const r = await obj.fetch(new Request(u, init))
        if (ns.afterAppend && r.status === 200 && JSON.parse(String(init?.body ?? '{}')).op === 'append') await ns.afterAppend()
        return r
      }),
    }),
  }
  return ns
}
