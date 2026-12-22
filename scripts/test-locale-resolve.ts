#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Locale resolution against a browser whose language is an ALIAS (pt-BR).
//
//   node scripts/test-locale-resolve.ts
//
// Two bugs, one browser: on pt-BR, locale() returned 'pt-BR' — no picker
// choice has that code, so Preferences showed English as selected while the
// UI was Portuguese — and choosing English CLEARED the override, so a reload
// fell back to the browser and came back Portuguese.

const store = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
})
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { language: 'pt-BR' } })

const i18n = await import('../kernel/src/i18n.ts')
const boot = () => i18n.registerI18n({ // a reload: registration re-resolves
  packed: { locales: ['pt'], table: { Delete: ['Excluir'] }, alias: { 'pt-BR': 'pt' } },
  choices: [{ code: 'en', label: 'English' }, { code: 'pt', label: 'Português' }],
})

let failed = 0
const ok = (cond: boolean, msg: string) => { console.log(`  ${cond ? 'ok  ' : 'FAIL'}  ${msg}`); if (!cond) failed++ }

boot()
ok(i18n.locale() === 'pt', `a pt-BR browser resolves to the picker code 'pt' (got ${i18n.locale()})`)
ok(i18n.localeChoices().some((c) => c.code === i18n.locale()), 'and that code is a picker choice')
ok(i18n.t('Delete') === 'Excluir', 'and translates')

i18n.setLocale('en')
boot()
ok(i18n.locale() === 'en', `choosing English survives a reload on a pt-BR browser (got ${i18n.locale()})`)

store.set('bento-lang', 'pt-BR') // an override written by an older build
boot()
ok(i18n.locale() === 'pt', 'a stored alias is canonicalised too')


console.log('\ninterpolated values are literal')
{
  const room = i18n.t('Room {name}', { name: 'A$&B' })
  ok(room === 'Room A$&B', `a $& in a value stays literal (got ${room})`)
  const note = i18n.t('Note {text}', { text: "x$'y$$z$`w" })
  ok(note === "Note x$'y$$z$`w", `other dollar patterns stay literal (got ${note})`)
}

console.log('\none pass over the template: an inserted value is never filled again')
{
  const eq = (got: string, want: string, msg: string) => ok(got === want, `${msg} (got ${JSON.stringify(got)})`)
  const both = '{who} removed {whom}'
  eq(i18n.t(both, { who: 'Ann {whom}', whom: 'Bo' }), 'Ann {whom} removed Bo', 'a value naming a LATER var stays as written')
  eq(i18n.t(both, { whom: 'Bo {who}', who: 'Ann' }), 'Ann removed Bo {who}', 'and with the keys passed in the other order')
  eq(i18n.t(both, { who: '{whom}', whom: '{who}' }), '{whom} removed {who}', 'two values naming each other stay as written')
  // Held before the change too: these guard against a careless one-pass rewrite.
  eq(i18n.t(both, { whom: 'Bo', who: 'Ann {whom}' }), 'Ann {whom} removed Bo', 'a value naming an EARLIER var stays as written')
  eq(i18n.t('Hi {name}', { name: 'x{name}x' }), 'Hi x{name}x', 'a value naming itself is filled once')
  eq(i18n.t('Hi {name}', { name: '{constructor} {toString}' }), 'Hi {constructor} {toString}', 'a value naming a prototype member stays as written')
  eq(i18n.t('{constructor} {toString} {__proto__} {name}', { name: 'x' }), '{constructor} {toString} {__proto__} x', 'nor does a template reach the prototype')

  eq(i18n.t('{n} of {n}, {n}', { n: 3 }), '3 of 3, 3', 'every occurrence is filled, and a number is stringified')
  eq(i18n.t('{n} left', { n: 0 }), '0 left', 'zero is a value')
  eq(i18n.t('{a} and {b}', { a: 'x' }), 'x and {b}', 'a placeholder with no var stays literal')
  eq(i18n.t('{{a}} {} { a }', { a: 'x' }), '{x} {} { a }', 'braces that are not a placeholder are left alone')
  eq(i18n.t('{a}', {}), '{a}', 'no vars at all leaves the template')
  eq(i18n.t('{a}|{b}', { a: '$& $1 $$', b: "$` $'" }), "$& $1 $$|$` $'", 'dollar patterns stay literal beside a second var')

  // a translation that puts the placeholders in the other order
  i18n.registerI18n({
    packed: { locales: ['pt'], table: { [both]: ['{whom} foi removido por {who}'] }, alias: { 'pt-BR': 'pt' } },
    choices: [{ code: 'en', label: 'English' }, { code: 'pt', label: 'Português' }],
  })
  i18n.setLocale('pt')
  eq(i18n.t(both, { who: 'Ann', whom: 'Bo' }), 'Bo foi removido por Ann', 'a translation may reorder the placeholders')
  eq(i18n.t(both, { who: 'Ann {whom}', whom: 'Bo' }), 'Bo foi removido por Ann {whom}', 'and its values are not filled again either')

  // x-pseudo accents the placeholder names too, so only names it leaves alone
  // ({k}) are filled. Pinned as it is today, not as it should be.
  i18n.setLocale('x-pseudo')
  eq(i18n.t('Row {k} of {name}', { k: 2, name: 'x' }), '⟦Rőw 2 őf {ñàmē}⟧', 'x-pseudo output is unchanged')
  i18n.setLocale('en')
}

console.log('\na pie label fills its formatter the same way')
{
  // Enough DOM for charts.ts to draw a pie into: elements with attributes,
  // children and text, serialised as their text.
  class El {
    kids: El[] = []; textContent = ''; style = {}
    setAttribute() {}
    appendChild(k: El) { this.kids.push(k); return k }
    append(...k: El[]) { this.kids.push(...k) }
    all(): string[] { return [this.textContent, ...this.kids.flatMap((k) => k.all())].filter(Boolean) }
  }
  const g = globalThis as Record<string, unknown>
  g.document = { createElementNS: () => new El(), createElement: () => new El() }
  g.XMLSerializer = class { serializeToString(e: El) { return e.all().join('\n') } }
  const { chartSnapshotSvg } = await import('../kernel/src/charts.ts')
  const label = (name: string, formatter: string) => chartSnapshotSvg({
    w: 400, h: 300, option: { series: [{ type: 'pie', label: { formatter }, data: [{ name, value: 4 }] }] },
  } as never).split('\n')
  const has = (name: string, formatter: string, want: string, msg: string) => {
    const got = label(name, formatter)
    ok(got.includes(want), `${msg} (got ${JSON.stringify(got)})`)
  }
  has('North', '{b}: {c} ({d}%)', 'North: 4 (100%)', 'name, value and share are filled')
  has('{c} {d}', '{b}: {c}', '{c} {d}: 4', 'a slice named "{c} {d}" keeps its name')
  has('A$&B', '{b}', 'A$&B', 'and $& in a slice name stays literal')
}

if (failed) { console.log(`\n${failed} check(s) failed`); process.exit(1) }
console.log('\nall checks passed')
