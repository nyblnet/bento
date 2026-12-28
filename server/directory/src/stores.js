// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 The Bento authors
//
// The ONE place where the directory makes or finds a Durable Object. Every
// object it has (accounts, the roster log, the incident index, the per-IP
// ledger) is made in the EU jurisdiction: Cloudflare runs it and keeps its
// storage there. PERMANENT: an object never moves, and the same name without
// the jurisdiction is ANOTHER, empty object, so a second way in would lose
// accounts as well as put them elsewhere. Nothing outside this file may turn a
// name into an object (scripts/test-directory-stores.ts holds that), and a
// platform that cannot name the jurisdiction refuses: no object is made.
//
// What the jurisdiction does not cover is in README.md, "Where it is kept".
//
// A LOCAL directory is the one exception, and the platform decides it: the
// jurisdiction is always asked for, and only workerd's own answer that it has
// none, together with DEV=1 and MAILER=log (devclock.js; tomlrules.mjs refuses
// both in wrangler.toml), makes the object without one, on this computer.

/** Where every object lives. Another value is another, empty directory. */
export const JURISDICTION = 'eu'
/** Every binding, and the class behind it (wrangler.toml). */
export const STORES = Object.freeze({ LEDGER: 'Ledger', ROSTER: 'Roster', OBINDEX: 'ObIndex', ROSTER_LOG: 'RosterLog', BACKUPS: 'Backup' })

const NOT_HERE = 'Jurisdiction restrictions are not implemented in workerd.'

/** The object `name` behind the binding `store`. Throws when it is not bound, or cannot be had in the jurisdiction. */
export function objectIn(env, store, name) {
  if (!Object.hasOwn(STORES, store)) throw new Error('no such store')
  const ns = env && env[store]
  if (!ns || typeof ns.idFromName !== 'function') throw new Error(`${store} is not bound`)
  if (typeof name !== 'string' || !name) throw new Error(`${store} needs a name`)
  if (typeof ns.jurisdiction !== 'function') throw new Error(`${store} cannot be kept in a jurisdiction here`)
  let there
  try { there = ns.jurisdiction(JURISDICTION) } catch (e) {
    if (e?.message !== NOT_HERE || env.DEV !== '1' || env.MAILER !== 'log') throw e
    there = ns
  }
  return there.get(there.idFromName(name))
}
