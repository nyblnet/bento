// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The bento/id sign-in host's release list: what the extension's tripwire
// (home/webext/src/tripwire*.js) checks signin.id.bento.page against. A list of
// its own, type `bento/id-signin/served`, never an entry in bento/home's: the
// sign-in host deploys on its own credentials and cadence, so a bento/home
// release cannot honestly describe it. Same envelope, key, serial and KEEP
// rules as bento/home's (scripts/lib/home-web-served.mjs); signed by
// scripts/sign-signin-served.mjs.
//
// The site IS the worker's map: server/signin/src/worker.js FILES (path →
// asset) is every path the host serves, and HEADERS is the one header set
// every response carries. So this module imports both rather than reading a
// _headers file, and hashes server/signin/public/<asset> for each path.
//
// What it emits, per path: sha256 and length; for each HTML document, its
// scripts in order (external only: the host's CSP has no 'unsafe-inline', and
// an inline script here is refused rather than listed), its element sequence,
// and the CSP and Cache-Control it is served with. No worker, ever: the host
// sends worker-src 'none', and the reader refuses a sign-in release with one.

import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { documentElements, documentScripts, nextServed } from './home-web-served.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const SIGNIN_TYPE = 'bento/id-signin/served'
export const SIGNIN_ORIGIN = 'https://signin.id.bento.page'
export const SIGNIN_DIR = path.join(root, 'server/signin')

const sha = (b) => createHash('sha256').update(b).digest('hex')

/**
 * One release of the sign-in host, from its source directory (default
 * server/signin): `origin` is where it is served (a rig passes a local one).
 */
export async function describeSignin({ dir = SIGNIN_DIR, origin = SIGNIN_ORIGIN, at = new Date().toISOString() } = {}) {
  const { FILES, HEADERS } = await import(pathToFileURL(path.join(dir, 'src/worker.js')).href)
  const files = {}
  for (const [p, [asset, type]] of Object.entries(FILES)) {
    const bytes = fs.readFileSync(path.join(dir, 'public', asset))
    const doc = /^text\/html\b/.test(type)
    const e = { sha256: sha(bytes), bytes: bytes.length, kind: doc ? 'document' : 'asset' }
    if (doc) {
      const html = bytes.toString('utf8')
      e.scripts = await documentScripts(html, origin + p)
      if (e.scripts.some((s) => s.sha256)) throw new Error(`${asset} has an inline script: the sign-in host's CSP would refuse it, and a list never names one`)
      e.elements = documentElements(html)
      e.csp = HEADERS['content-security-policy']
      e.cacheControl = HEADERS['cache-control']
    }
    files[p] = e
  }
  return { at, workers: [], origins: { [origin]: { role: 'signin', files } } }
}

/** The next sign-in list after `held` (verified by the caller), or the first when null. */
export const nextSignin = (held, release, at, opts = {}) => nextServed(held, release, at, { ...opts, type: SIGNIN_TYPE })
