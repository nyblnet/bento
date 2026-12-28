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
//   E1b the module is, byte for byte, the one that was reviewed: what it does is permanent, so an edit is a decision
//   E2  every file worker.js reaches: nothing outside stores.js can make or find an object, or use another store (planted bad inputs)
//   E3  the real worker, its objects and the log's writer: every object they reach was made in the jurisdiction
//   E4  wrangler.toml: exactly the stores in stores.js, no other storage, no Workers Logs (the sign-in host too)
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
// @ts-ignore: .js sources
import { JURISDICTION, STORES, objectById, objectIn } from '../server/directory/src/stores.js'
// @ts-ignore
import worker, { Backup, Ledger, ObIndex, Roster, RosterLog } from '../server/directory/src/worker.js'
// @ts-ignore
import { appendLeaf } from '../server/directory/src/rosterlog.js'
// @ts-ignore
import { signinTomlProblems, tomlProblems } from '../server/directory/tomlrules.mjs'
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
  const local = { DEV: '1', MAILER: 'log' }
  made.length = 0; objectIn({ LEDGER, ...local }, 'LEDGER', 'x')
  ok(made[0]?.jurisdiction === 'eu', 'E1 a platform that has jurisdictions gets eu even with DEV=1 and MAILER=log (a remote preview)')
  // workerd's own words, measured under wrangler dev 4.166 and 4.177
  const refusing = (why: string) => ({ ...LEDGER, jurisdiction: () => { throw new Error(why) } })
  const none = 'Jurisdiction restrictions are not implemented in workerd.'
  made.length = 0; objectIn({ LEDGER: refusing(none), ...local }, 'LEDGER', 'x')
  ok(made.length === 1 && made[0].jurisdiction === undefined, 'E1 a local directory, on a platform that says it has none: made here')
  made.length = 0
  ok([{}, { DEV: '1' }, { MAILER: 'log' }, { DEV: '1', MAILER: 'ses' }].every((e) => thrown(() => objectIn({ LEDGER: refusing(none), ...e }, 'LEDGER', 'x')) === none) && made.length === 0, 'E1 the same answer anywhere else is an error, and no object is made')
  ok(thrown(() => objectIn({ LEDGER: refusing('internal error'), ...local }, 'LEDGER', 'x')) === 'internal error' && made.length === 0, 'E1 any other refusal is an error, a local directory included')
  for (const [store, name] of [['LEDGER', 'ledger'], ['ROSTER', 'a'.repeat(64)], ['OBINDEX', 'ob:2026-12-28'], ['OBINDEX', 'incidents'], ['ROSTER_LOG', 'log'], ['BACKUPS', 'backup']]) {
    made.length = 0; objectIn({ [store]: platform(null, () => ({}), made), STORE_IN: 'us' }, store, name)
    ok(made.length === 1 && made[0].jurisdiction === 'eu' && made[0].name === name, `E1 ${store} ${name.slice(0, 13)}: eu`)
  }
  ok(thrown(() => objectIn({}, 'LEDGER', 'x')) && thrown(() => objectIn({ LEDGER }, 'OTHER', 'x')) && thrown(() => objectIn({ LEDGER }, 'LEDGER', '')), 'E1 not bound, no such store, or no name: refused')
}

// ---- E1c: by the platform's id ----
{
  const got: unknown[] = [], eu = { idFromName: () => 0, idFromString: (x: string) => { if (x.startsWith('0')) throw new Error('not of this namespace'); return { x } }, get: (i: unknown) => { got.push(i); return i } }
  const ns = { ...eu, get: () => { throw new Error('outside') }, jurisdiction: (j: string) => (j === 'eu' ? eu : thrown(() => { throw new Error('bad') })) }
  objectById({ ROSTER: ns }, 'ROSTER', 'a'.repeat(64))
  ok(got.length === 1, 'E1c an object is found by its id, in eu')
  ok(['', 'x', 'A'.repeat(64), 'a'.repeat(63), undefined].every((i) => thrown(() => objectById({ ROSTER: ns }, 'ROSTER', i as string)) === 'ROSTER needs an id') && thrown(() => objectById({ ROSTER: ns }, 'ROSTER', '0'.repeat(64))) === 'not of this namespace', 'E1c anything else is refused, by us or by the platform')
}

// ---- E1b ----
/** The code: without // lines and block comments that have their lines to themselves. Code beside a comment stays. */
const code = (t: string) => {
  let inside = false
  return t.split('\n').filter((l) => {
    if (inside) { if (!l.includes('*/')) return false; inside = false; return !/\*\/\s*$/.test(l) || l.indexOf('*/') !== l.lastIndexOf('*/') }
    if (/^\s*\/\//.test(l)) return false
    if (/^\s*\/\*/.test(l)) { if (!l.includes('*/')) { inside = true; return false } return !/^\s*\/\*(?:(?!\*\/).)*\*\/\s*$/.test(l) }
    return true
  }).join('\n')
}
{
  const sum = createHash('sha256').update(readFileSync(join(D, 'src/stores.js'))).digest('hex')
  ok(sum === 'cfa194deffb32a71bcf3d50498d7dfb2bf18650a7f3aa1bc8a782dd10f48ae64', `E1b stores.js is the code that was reviewed; if you meant to change it, read its head first, then put the new sum here (${sum})`)
}

// ---- E2 ----
{
  const names = Object.keys(STORES).join('|')
  const RULES: [string, RegExp][] = [
    ['makes an object id', /\b(idFromName|idFromString|newUniqueId|getByName)\b/],
    ['reaches past stores.js for a binding', new RegExp(`\\.(${names})\\s*(\\?\\.)?[.[]|\\[\\s*['"\`](${names})['"\`]\\s*\\]|\\{[^{}]*\\b(${names})\\b[^{}]*\\}\\s*=[^=>]`)],
    ['names a jurisdiction of its own', /\.jurisdiction\s*\(/],
    ['uses other storage', /\bcaches\s*\.|\bindexedDB\b|\blocalStorage\b/],
  ]
  const wrong = (s: string) => RULES.filter(([, re]) => re.test(code(s))).map(([w]) => w)
  // every file worker.js reaches, whatever its folder or ending, and every file in src/ beside them
  const files = new Set<string>()
  const reach = (f: string) => {
    if (files.has(f)) return
    files.add(f)
    const t = readFileSync(f, 'utf8')
    for (const m of t.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)(['"`])(\.[^'"`]*)\1/g)) reach(join(dirname(f), m[2]))
  }
  reach(join(D, 'src/worker.js'))
  const reached = files.size
  for (const f of readdirSync(join(D, 'src'), { recursive: true, withFileTypes: true })) if (f.isFile()) reach(join(f.parentPath, f.name))
  const bad = [...files].filter((f) => f !== join(D, 'src/stores.js')).flatMap((f) => wrong(readFileSync(f, 'utf8')).map((w) => `${f.slice(D.length)} ${w}`))
  ok(reached > 25 && [...files].some((f) => f.includes('/kernel/src/')) && bad.length === 0, `E2 nothing outside stores.js makes or finds an object, or has other storage (${files.size} files, ${reached} reached from worker.js${bad.length ? ': ' + bad : ''})`)
  const imports = [...files].flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/^\s*(?:import|export)\b[^'"\n]*\bfrom\s*['"]([^.'"][^'"]*)['"]/gm)].map((m) => m[1]))
  ok(imports.length === 0, `E2 the Worker imports no package that could (${imports})`)
  ok(wrong(readFileSync(join(D, 'src/stores.js'), 'utf8')).length > 0, 'E2 control: stores.js itself would be seen')
  for (const line of ['const o = env.ROSTER.get(env.ROSTER.idFromName(k))', 'const n = env.ROSTER; n.getByName(k)', "env['LEDGER'].newUniqueId()", 'const { ROSTER_LOG } = env', 'env.OBINDEX.get(id)', 'x.jurisdiction("us")', 'await caches.default.put(r, s)', "const s = 'a/*'; env.ROSTER.getByName(k) // */",
    '/* by hash */ return env.ROSTER.get(env.ROSTER.idFromName(k))', '/** @type {X} */ const o = env.ROSTER.get(id)', '/*\n * a\n */ env.LEDGER.newUniqueId()'])
    ok(wrong(line).length > 0, `E2 planted: ${line}`)
  ok(wrong('// env.ROSTER.idFromName is not for here\n/**\n * caches.default\n */\n/* newUniqueId */').length === 0, 'E2 control: a comment is no use of it')
}

// ---- E3 ----
{
  const made: Id[] = []
  const env: Record<string, unknown> = { ...directoryLogEnv(null), CHALLENGE_KEY: 'x'.repeat(40), DIR_KID: 'dir-1', INCIDENTS: '[]', MAILER: { send: async () => {} } }
  const classes: Record<string, unknown> = { Ledger, Roster, ObIndex, RosterLog, Backup }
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
    await ask('/v1/log/checkpoint'), await ask('/v1/backup/status'),
  ]) status.push(r.status)
  const info = await (await ask('/v1/log/info')).json() as { storedIn?: string }
  await appendLeaf(env, 'not a leaf').catch(() => {})
  ok(Object.keys(STORES).every((b) => seen[b] > 0), `E3 control: every store was reached (${JSON.stringify(seen)}; answers ${status})`)
  ok(made.length > 8 && made.every((i) => i.jurisdiction === 'eu'), `E3 every object reached was made in eu (${made.length})`)
  ok(info.storedIn === 'eu', `E3 the log says where its object is (${info.storedIn})`)
  ok(TEST_MIN_COUNTERSIGN_AT > 0, 'E3 control: the log is configured')
  const m = new Map<string, unknown>()
  const astray = new RosterLog({ id: {}, storage: { get: async (k: string) => m.get(k), put: async (k: string, v: unknown) => { m.set(k, v) }, getAlarm: async () => null, setAlarm: async () => {} } }, env)
  const said = await (await astray.fetch(new Request('https://log/op', { method: 'POST', body: JSON.stringify({ op: 'info' }) }))).json()
  ok(said.origin && said.storedIn === null, `E3 a log object made elsewhere says so: storedIn is read off the object (${said.storedIn})`)
}

// ---- E4 ----
{
  const toml = readFileSync(join(D, 'wrangler.toml'), 'utf8')
  ok(tomlProblems(toml).length === 0, `E4 wrangler.toml has the stores of stores.js, no other storage, no Workers Logs (${tomlProblems(toml)})`)
  const swap = (a: string, b: string) => { if (!toml.includes(a)) throw new Error(`no ${a}`); return toml.replace(a, b) }
  const top = 'main = "src/worker.js"\n'
  for (const [what, t] of Object.entries({
    'logs switched on beside enabled = false': swap('enabled = false', 'enabled = false\nlogs.enabled = true'),
    'an inline logs table': swap('enabled = false', 'enabled = false\nlogs = { enabled = true }'),
    'a logs table of its own': toml + '\n[observability.logs]\nenabled = true\n',
    'no [observability] at all': swap('[observability]\nenabled = false\n', ''),
    "another Worker's objects": swap('class_name = "Roster"', 'class_name = "Roster"\nscript_name = "other"'),
    'a KV namespace': toml + '\n[[kv_namespaces]]\nbinding = "KV"\nid = "x"\n', 'a service': swap(top, top + 'services = []\n'),
    'a store more': toml + '\n[[durable_objects.bindings]]\nname = "MORE"\nclass_name = "More"\n', 'an environment of its own': toml + '\n[env.staging]\nname = "x"\n',
    'a class taken from another Worker': swap('new_sqlite_classes = ["Roster"]', 'transferred_classes = [{from="Roster", from_script="other", to="Roster"}]'),
    'a class deleted': toml + '\n[[migrations]]\ntag = "v5"\ndeleted_classes = ["Roster"]\n', 'a class without its migration': swap('new_sqlite_classes = ["ObIndex"]', 'new_sqlite_classes = ["Other"]'),
    'DEV in [vars]': swap('MAILER = "ses"', 'MAILER = "ses"\nDEV = "1"'), 'mail to the log': swap('MAILER = "ses"', 'MAILER = "log"'),
    'a value over several lines': swap('LOG_WITNESSES = "[]"', "LOG_WITNESSES = '''\n[]'''"),
  })) ok(tomlProblems(t).length > 0, `E4 planted: ${what} (${tomlProblems(t)[0]})`)
  ok(tomlProblems(swap('class_name = "Ledger"', "class_name = \"Ledger\" # the per-IP counts").replace('LOG_WITNESSES = "[]"', `LOG_WITNESSES = '[{"name":"w # 1","vkey":"v","url":"https://w.example"}]' # one`)).length === 0, 'E4 control: a comment beside a setting, and a filled-in witness list, are fine')
  const signin = readFileSync(join(D, '../signin/wrangler.toml'), 'utf8')
  ok(signinTomlProblems(signin).length === 0, `E4 the sign-in host has no storage and no Workers Logs (${signinTomlProblems(signin)})`)
  for (const [what, t] of Object.entries({ traces: signin + '\n[observability.traces]\nenabled = true\n', logpush: 'logpush = true\n' + signin, 'a tail consumer': signin + '\n[[tail_consumers]]\nservice = "x"\n', 'an environment': signin + '\n[env.p.observability]\nenabled = true\n', 'logs on': signin.replace('enabled = false', 'enabled = true') }))
    ok(signinTomlProblems(t).length > 0, `E4 planted, the sign-in host: ${what}`)
  // wrangler reads wrangler.json and wrangler.jsonc before wrangler.toml, which is then ignored
  const beside = ['', '../signin/'].flatMap((d) => ['wrangler.json', 'wrangler.jsonc'].filter((f) => existsSync(join(D, d, f))).map((f) => d + f))
  ok(beside.length === 0, `E4 no other wrangler configuration lies beside either wrangler.toml (${beside})`)
}
console.log(`\n${pass}/${pass + fail} passed`)
if (fail) process.exit(1)
