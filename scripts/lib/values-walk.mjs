// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Every place of a document (JSON), and what is put there instead: for rigs that hold an app to "values of a document are shown as
// text". Nothing here knows of an app. It brings a document with every field of its format, a way to open one, and a look at every
// view (test-dash-values-browser.mjs is the first).
//
// One place at a time is some thousand documents to open. So places far apart are replaced together, and a group in which something
// goes wrong is split until one is left. A value that keeps a document from opening hides what else is wrong there: the app names
// those (`alone`), and they are looked at by themselves.

/** The kinds of value: a text, an address where a colour is, the same behind a value that a style takes, and the text where a list, a
 *  list of lists or an object belongs; and nothing, a number, and the place left out, which carry no text and only show what it costs. */
export const formsOf = (text) => ({ text, address: 'url(http://127.0.0.1:9/f)', style: 'red;background:url(http://127.0.0.1:9/f)', object: { length: text, code: text, name: text, f: text }, list: [text], lists: [[text]], nothing: null, number: 5, gone: undefined })

export const named = (place) => place.join('.')

/** All places, of what holds others as of a value itself; not those at the top that are in `but`. */
export function places(doc, but = []) {
  const out = []
  const walk = (x, p) => { if (p.length && !(p.length === 1 && but.includes(p[0]))) out.push(p); if (x && typeof x === 'object') for (const k of Object.keys(x)) walk(x[k], [...p, k]) }
  walk(doc, [])
  return out
}

/** `doc` itself, with that value in each of those places. */
export function replaced(doc, list, value) {
  for (const p of list) { let o = doc; for (const k of p.slice(0, -1)) o = o[k]; o[p.at(-1)] = structuredClone(value) }
  return doc
}

const inside = (a, b) => a.length < b.length && a.every((k, i) => k === b[i])

/** What to open: `{ form, v, list }`, about `each` places in one. `alone`: by form, the names of those to look at by themselves.
 *  `deciding`: does a place decide whether something else is shown at all (an id, a list of columns)? Such a one hides what is wrong
 *  elsewhere, so it is with none but its like, `few` at a time and far apart. */
export function jobsFor(all, forms, alone = {}, each = 25, deciding = () => false, few = 6) {
  const jobs = []
  // (a place and one inside it cannot both be replaced: that one goes to the next group that has room for it)
  const share = (list, size) => {
    const n = Math.max(1, Math.ceil(list.length / size)), groups = Array.from({ length: n }, () => [])
    list.forEach((p, i) => { let g = i % n; while (groups[g]?.some((x) => inside(x, p) || inside(p, x))) g++; (groups[g] ??= []).push(p) })
    return groups.filter((g) => g.length)
  }
  for (const [form, v] of Object.entries(forms)) {
    const by = new Set(alone[form] ?? []), rest = all.filter((p) => !by.has(named(p)))
    for (const p of all) if (by.has(named(p))) jobs.push({ form, v, list: [p] })
    for (const list of [...share(rest.filter((p) => !deciding(p)), each), ...share(rest.filter(deciding), few)]) jobs.push({ form, v, list })
  }
  return jobs
}

export const halves = (job) => { const h = job.list.length >> 1; return [{ ...job, list: job.list.slice(0, h) }, { ...job, list: job.list.slice(h) }] }
