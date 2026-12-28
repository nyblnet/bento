#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/id directory: every Durable Object is made in the EU jurisdiction, in
// one place (server/directory/src/stores.js), and there is no other storage.
//
//   node scripts/test-directory-stores.ts
//
//   E1  objectIn: only through jurisdiction('eu'); a platform without one is refused; the local exception
//       needs BOTH of its settings
//   E2  the source: nothing outside stores.js can make or find an object, or use another store (planted bad inputs)
//   E3  the real worker, its objects and the log's writer: every object they reach was made in the jurisdiction
//   E4  wrangler.toml: exactly the stores in stores.js, no other storage, no Workers Logs (the sign-in host too)
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
// @ts-ignore: .js sources
import { JURISDICTION, STORES, objectIn } from '../server/directory/src/stores.js'
// @ts-ignore
import worker, { Ledger, ObIndex, Roster, RosterLog } from '../server/directory/src/worker.js'
// @ts-ignore
import { appendLeaf } from '../server/directory/src/rosterlog.js'
// @ts-ignore
import { directoryLogEnv, TEST_MIN_COUNTERSIGN_AT } from './lib/directory-log-env.mjs'

let pass = 0, fail = 0
const ok = (c: unknown, m: string) => { if (c) pass++; else fail++; console.log(`${c ? 'ok  ' : 'FAIL'} ${m}`) }
const thrown = (f: () => unknown) => { try { f(); return '' } catch (e) { return (e as Error).message } }
const D = fileURLToPath(new URL('../server/directory/', import.meta.url))

type Id = { name: string, jurisdiction?: string }
type Obj = { fetch(r: Request): Promise<Response> }
/** A namespace as the platform has it: ids of a jurisdiction are other ids, and its objects know where they are. */
function platform(Klass: (new (s: unknown, e: unknown) => Obj) | null, env: () => unknown, made: Id[]) {
  const objs = new Map<string, Obj>()
  const ns = (j?: string) => ({
    ...(j ? {} : { jurisdiction: (to: string) => { if (!['eu', 'us', 'fedramp'].includes(to)) throw new Error('bad jurisdiction'); return ns(to) } }),
    idFromName: (name: string): Id => ({ name, ...(j ? { jurisdiction: j } : {}) }),
    get(id: Id) {
      if (j && id.jurisdiction !== j) throw new Error('another jurisdiction')
      made.push(id)
      const key = `${id.jurisdiction ?? '-'}/${id.name}`
      if (!objs.has(key) && Klass) {
        const m = new Map<string, unknown>()
        let alarm: number | null = null
        const list = (o?: { prefix?: string }) => new Map([...m].filter(([k]) => !o?.prefix || k.startsWith(o.prefix)).sort(([a], [b]) => (a < b ? -1 : 1)))
        objs.set(key, new Klass({ id, blockConcurrencyWhile: (f: () => unknown) => f(), storage: {
          get: async (k: string) => structuredClone(m.get(k)), put: async (k: string, v: unknown) => { m.set(k, structuredClone(v)) },
          delete: async (k: string | string[]) => { for (const x of [k].flat()) m.delete(x) }, list: async (o?: { prefix?: string }) => list(o),
          setAlarm: async (t: number) => { alarm = t }, getAlarm: async () => alarm,
        } }, env()))
      }
      return { id, fetch: (u: string, i?: RequestInit) => objs.get(key)!.fetch(new Request(u, i)) }
    },
  })
  return ns()
}

// ---- E1 ----
{
  const made: Id[] = []
  const LEDGER = platform(null, () => ({}), made)
  objectIn({ LEDGER }, 'LEDGER', 'x')
  ok(JURISDICTION === 'eu' && made.length === 1 && made[0].jurisdiction === 'eu' && made[0].name === 'x', 'E1 an object is made in the jurisdiction eu')
  const old = { idFromName: (n: string) => n, get: () => { throw new Error('made') } }
  ok(/cannot be kept in a jurisdiction/.test(thrown(() => objectIn({ LEDGER: old }, 'LEDGER', 'x'))), 'E1 a platform that knows no jurisdictions is refused, and no object is made')
  for (const [env, what] of [[{ DEV: '1', MAILER: 'ses' }, 'DEV=1 with real mail'], [{ MAILER: 'log' }, 'MAILER=log alone'], [{ DEV: 'true', MAILER: 'log' }, 'DEV not exactly 1']] as const) {
    made.length = 0; objectIn({ LEDGER, ...env }, 'LEDGER', 'x')
    ok(made[0]?.jurisdiction === 'eu', `E1 ${what} is no local directory: still eu`)
  }
  made.length = 0; objectIn({ LEDGER, DEV: '1', MAILER: 'log' }, 'LEDGER', 'x')
  ok(made.length === 1 && made[0].jurisdiction === undefined, 'E1 a local directory (DEV=1 and MAILER=log): no jurisdiction, which wrangler dev refuses')
  ok(thrown(() => objectIn({}, 'LEDGER', 'x')) && thrown(() => objectIn({ LEDGER }, 'OTHER', 'x')) && thrown(() => objectIn({ LEDGER }, 'LEDGER', '')), 'E1 not bound, no such store, or no name: refused')
}

// ---- E2 ----
{
  const bare = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
  const names = Object.keys(STORES).join('|')
  const RULES: [string, RegExp][] = [
    ['makes an object id', /\b(idFromName|idFromString|newUniqueId|getByName)\b/],
    ['reaches past stores.js for a binding', new RegExp(`\\.(${names})\\s*(\\?\\.)?[.[]|\\[\\s*['"\`](${names})['"\`]\\s*\\]|\\{[^{}]*\\b(${names})\\b[^{}]*\\}\\s*=[^=>]`)],
    ['names a jurisdiction of its own', /\.jurisdiction\s*\(/],
    ['uses other storage', /\bcaches\s*\.|\bindexedDB\b|\blocalStorage\b/],
  ]
  const wrong = (s: string) => RULES.filter(([, re]) => re.test(bare(s))).map(([w]) => w)
  const files = readdirSync(join(D, 'src')).filter((f) => f.endsWith('.js'))
  const bad = files.filter((f) => f !== 'stores.js').flatMap((f) => wrong(readFileSync(join(D, 'src', f), 'utf8')).map((w) => `${f} ${w}`))
  ok(files.length > 20 && bad.length === 0, `E2 nothing outside stores.js makes or finds an object, or has other storage (${files.length} files${bad.length ? ': ' + bad : ''})`)
  ok(wrong(readFileSync(join(D, 'src/stores.js'), 'utf8')).length > 0, 'E2 control: stores.js itself would be seen')
  for (const line of ['const o = env.ROSTER.get(env.ROSTER.idFromName(k))', 'const n = env.ROSTER; n.getByName(k)', "env['LEDGER'].newUniqueId()", 'const { ROSTER_LOG } = env', 'env.OBINDEX.get(id)', 'x.jurisdiction("us")', 'await caches.default.put(r, s)'])
    ok(wrong(line).length > 0, `E2 planted: ${line}`)
  ok(wrong('// env.ROSTER.idFromName is not for here\n/* caches.default */').length === 0, 'E2 control: a comment is no use of it')
}

// ---- E3 ----
{
  const made: Id[] = []
  const env: Record<string, unknown> = { ...directoryLogEnv(null), CHALLENGE_KEY: 'x'.repeat(40), DIR_KID: 'dir-1', INCIDENTS: '[]', MAILER: { send: async () => {} } }
  const classes: Record<string, unknown> = { Ledger, Roster, ObIndex, RosterLog }
  for (const [b, c] of Object.entries(STORES)) env[b] = platform(classes[c as string] as never, () => env, made)
  const seen: Record<string, number> = {}
  const real = { ...env }
  for (const b of Object.keys(STORES)) { const ns = real[b] as { jurisdiction: (j: string) => unknown }; env[b] = { ...ns, jurisdiction: (j: string) => { seen[b] = (seen[b] ?? 0) + 1; return ns.jurisdiction(j) } } }
  const ask = (path: string, body?: unknown, origin = '') => worker.fetch(new Request('https://id.bento.page' + path, { ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), headers: { 'cf-connecting-ip': '192.0.2.1', ...(origin ? { origin } : {}) } }), env)
  const a = 'someone@example.com'
  const status: number[] = []
  for (const r of [
    await ask(`/v1/roster?e=${encodeURIComponent(a)}`), await ask('/v1/roster/setup/start', { email: a }), await ask('/v1/roster/reset/start', { email: a }),
    await ask('/v1/web/challenge', { address: a }, 'https://signin.id.bento.page'), await ask(`/v1/device/status?e=${encodeURIComponent(a)}&c=${'A'.repeat(43)}`),
    await ask('/v1/log/checkpoint'),
  ]) status.push(r.status)
  const info = await (await ask('/v1/log/info')).json() as { storedIn?: string }
  await appendLeaf(env, 'not a leaf').catch(() => {})
  ok(Object.keys(STORES).every((b) => seen[b] > 0), `E3 control: every store was reached (${JSON.stringify(seen)}; answers ${status})`)
  ok(made.length > 8 && made.every((i) => i.jurisdiction === 'eu'), `E3 every object reached was made in eu (${made.length})`)
  ok(info.storedIn === 'eu', `E3 the log says where its object is (${info.storedIn})`)
  ok(TEST_MIN_COUNTERSIGN_AT > 0, 'E3 control: the log is configured')
}

// ---- E4 ----
{
  const strip = (f: string) => readFileSync(join(D, f), 'utf8').replace(/^\s*#.*$/gm, '')
  const toml = strip('wrangler.toml')
  const bound = [...toml.matchAll(/^\[\[durable_objects\.bindings\]\]\s*\nname = "(\w+)"\s*\nclass_name = "(\w+)"/gm)].map((m) => `${m[1]}:${m[2]}`).sort()
  ok(JSON.stringify(bound) === JSON.stringify(Object.entries(STORES).map(([b, c]) => `${b}:${c}`).sort()), `E4 wrangler.toml binds exactly the stores in stores.js (${bound})`)
  const tables = [...toml.matchAll(/^\[\[?([a-z_.0-9]+)\]?\]/gm)].map((m) => m[1])
  const known = new Set(['secrets', 'observability', 'vars', 'durable_objects.bindings', 'migrations'])
  ok(tables.length > 5 && tables.every((t) => known.has(t)) && !/\b(kv_namespaces|r2_buckets|d1_databases|queues|analytics_engine_datasets|tail_consumers|logpush)\b/.test(toml), `E4 no other storage is bound (${[...new Set(tables)]})`)
  for (const f of ['wrangler.toml', '../signin/wrangler.toml']) ok(/^\[observability\]\s*\nenabled = false$/m.test(strip(f)), `E4 ${f}: Workers Logs are off`)
}
console.log(`\n${pass}/${pass + fail} passed`)
if (fail) process.exit(1)
