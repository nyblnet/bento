#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// What a released space says about itself, which no later release can correct in
// a file somebody already has.
//
//   npm run build:single --prefix spaces && node --no-warnings scripts/test-spaces-release.ts
//
//   - "What's new" in the update card opens the release of bento/SPACES. It
//     pointed at `vX.Y.Z`, which is a tag of bento/slides.
//   - The notices that have to go with every copy are in the shell, and stay in
//     it (postbuild keeps the comment that begins with NOTICE).
//   - The opening screen has its look. The packer takes the first <style> after
//     the first "<body", and an exporter's template once stood before the real one:
//     the shell shipped a literal `${…}` for a style sheet, and nothing was red.
//   - The first six lead-ins of the version's changelog section are all a reader
//     sees in the update dialog, signed, so they have to stand on their own.
import { readFileSync } from 'node:fs'
import { APPS, tagFor } from './apps.mjs'

let checks = 0, failures = 0
const ok = (c: unknown, m: string): void => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const read = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

// (caught, so that a tree without it says so in a row)
const page = await import('../spaces/src/releasepage.ts').catch(() => null)
ok(page?.releasePage('0.2.0') === `https://github.com/nyblnet/bento/releases/tag/${tagFor(APPS.spaces, '0.2.0')}`, `"What's new" opens the tag a spaces release gets (${page?.releasePage('0.2.0')})`)
ok(!/releases\/tag\//.test(read('spaces/src/about.ts')), 'and About spells no release address of its own')

const notice = read('spaces/index.html').match(/<!--\s*NOTICE[\s\S]*?-->/)?.[0].replace(/\s+/g, ' ') ?? ''
ok(/The Bento authors/.test(notice) && /MIT License: Permission is hereby granted/.test(notice), 'the shell carries the MIT text')
ok(/Lucide Icons and Contributors/.test(notice) && /ISC License: Permission to use/.test(notice) && /Cole Bemis/.test(notice), 'and the notice for the icons drawn from Lucide and Feather')
ok(!/--/.test(notice.slice(4, -3)), 'and nothing in it that ends or breaks an HTML comment')

const built = read('spaces/dist-single/Bento_Spaces.bento.html')
const splash = built.match(/<style[^>]*>[^<]*#bento-splash\{[^<]*<\/style>/)?.[0] ?? ''
ok(/@keyframes bsTile/.test(splash) && !/<style[^>]*>\$\{/.test(built), `the built shell paints its opening screen (${splash.length} letters of style)`)
ok(/Lucide Icons and Contributors/.test(built) && /ISC License: Permission to use/.test(built) && /MIT License: Permission is hereby granted/.test(built), 'and carries the notices')

const version = JSON.parse(read('spaces/package.json')).version
const log = read('spaces/CHANGELOG.md')
const at = log.indexOf(`## [${version}]`)
const next = log.indexOf('\n## ', at + 1)
const section = at < 0 ? '' : log.slice(at, next < 0 ? undefined : next)
const heads = [...section.matchAll(/^- \*\*(.+?)\*\*/gms)].map((m) => m[1].replace(/\s+/g, ' '))
ok(heads.length >= 6 && heads.slice(0, 6).every((h) => h.length <= 90 && !/^Fixed/.test(h)), `the update dialog has six short lead-ins to show (${heads.length} in the section)`)

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
