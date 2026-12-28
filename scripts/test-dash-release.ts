#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// What a released workbook says about itself, which no later release can correct in
// a file somebody already has.
//
//   npm run build:single --prefix dash && node --no-warnings scripts/test-dash-release.ts
//
//   - "What's new" in the update card opens the release of bento/DASH. A bare
//     `vX.Y.Z` is a tag of bento/slides.
//   - The notices that have to go with every copy are in the shell, and stay in
//     it (postbuild keeps the comment that begins with NOTICE).
//   - The opening screen has its look. The packer takes the first <style> after
//     the first "<body"; in bento/spaces a template in the code once stood before it.
//   - The first six lead-ins of the version's changelog section are all a reader
//     sees in the update dialog, signed, so they have to stand on their own.
//   - No browser rig asks bento.page: a saved workbook looks for updates when it is opened,
//     and after a release there is an answer, so a rig would test another shell's news.
import { readFileSync, readdirSync } from 'node:fs'
import { APPS, tagFor } from './apps.mjs'

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const read = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

// (caught, so that a tree without it says so in a row)
const page = await import('../dash/src/releasepage.ts').catch(() => null)
ok(page?.releasePage('0.3.0') === `https://github.com/nyblnet/bento/releases/tag/${tagFor(APPS.dash, '0.3.0')}`, `"What's new" opens the tag a dash release gets (${page?.releasePage('0.3.0')})`)
ok(!/releases\/tag\//.test(read('dash/src/settings.ts') + read('dash/src/about.ts')), 'and Settings and About spell no release address of their own')

const notice = read('dash/index.html').match(/<!--\s*NOTICE[\s\S]*?-->/)?.[0].replace(/\s+/g, ' ') ?? ''
ok(/The Bento authors/.test(notice) && /MIT License: Permission is hereby granted/.test(notice), 'the shell carries the MIT text')
ok(/Lucide Icons and Contributors/.test(notice) && /ISC License: Permission to use/.test(notice) && /Cole Bemis/.test(notice), 'and the notice for the icons drawn from Lucide and Feather')
ok(!/--/.test(notice.slice(4, -3)), 'and nothing in it that ends or breaks an HTML comment')

const built = read('dash/dist-single/Bento_Dash.bento.html')
const splash = built.match(/<style[^>]*>[^<]*#bento-splash\s*\{[^<]*<\/style>/)?.[0] ?? ''
ok(/@keyframes bsSweep/.test(splash) && !/<style[^>]*>\$\{/.test(built), `the built shell paints its opening screen (${splash.length} letters of style)`)
ok(notice.length > 1000 && built.replace(/\s+/g, ' ').includes(notice), 'and carries the notices whole')

const version = JSON.parse(read('dash/package.json')).version
const log = read('dash/CHANGELOG.md')
const at = log.indexOf(`## [${version}]`)
const next = log.indexOf('\n## ', at + 1)
const section = at < 0 ? '' : log.slice(at, next < 0 ? undefined : next)
const heads = [...section.matchAll(/^- \*\*(.+?)\*\*/gms)].map((m) => m[1].replace(/\s+/g, ' '))
ok(heads.length >= 6 && heads.slice(0, 6).every((h) => h.length <= 90 && !/^Fixed/.test(h)), `the update dialog has six short lead-ins to show (${heads.length} in the section)`)

const open = readdirSync(new URL('.', import.meta.url)).filter((f) => /^test-dash-.*-browser\.mjs$/.test(f))
  .filter((f) => !/args: NO_NET|route\(|offline: true/.test(read(`scripts/${f}`)))
ok(!open.length, `every browser rig of dash refuses the network${open.length ? `: not ${open.join(', ')}` : ''}`)

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
