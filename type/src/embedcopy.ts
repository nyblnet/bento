// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// DOCUMENTS EMBEDDED IN A COPY FOR SOMEBODY ELSE.
//
// An `embed` block carries the whole document it shows (embed.ts). What a copy leaves out
// of the document around it, by class (docclass.ts, 'history'), it leaves out of the ones
// inside it, at every depth: earlier versions, the salt, and comments. The kernel's copy
// table works on top-level fields and never looks into a block, so this does.
//
// The embedded document can be any Bento app's, so its fields are named here, for each
// app, by what they hold; slides/src/envelope.ts does the same for a deck's copies.
//
// The same is left out when a document is embedded (forEmbedding), so that none of it reaches
// a live session, which sends a block whole. A document embedded before that keeps it in
// the file, its recovery copy, an invite that takes the history along, and the session.

import type { TypeDoc } from './model.ts';

/** Of a whole document: its keys, and each app's record of its past (type and spaces). */
const LEFT_OUT: ReadonlySet<string> = new Set(['collab', 'revisions', 'historySalt', 'trail']);
/** Of a slide: what the deck's team tells each other. Speaker notes are the deck's content. */
const OF_A_SLIDE = ['comments', 'status', 'owner'] as const;
/** Deeper than this is not a real document: left out rather than kept unread. */
const DEPTH = 16;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isBento = (v: Obj): boolean => typeof v.format === 'string' && v.format.startsWith('bento/');

/** Review threads, as any of the apps save them: a list or a map of things with an id and an
 *  author, or messages. By shape, so that a data column called "comments" stays. */
const isThreads = (v: unknown): boolean => {
  if (typeof v !== 'object' || v === null) return false;
  const all = Object.values(v);
  return all.length > 0 && all.every(c => isObj(c) && typeof c.id === 'string' && (typeof c.author === 'string' || Array.isArray(c.messages)));
};

/** `v` without all that; undefined for a document too deep to read. Never changes `v`. */
function strip(v: unknown, depth: number, isDoc: boolean): unknown {
  if (Array.isArray(v)) return v.map(x => strip(x, depth, false)).filter((x, i) => x !== undefined || v[i] === undefined);
  if (!isObj(v)) return v;
  const doc = isDoc || isBento(v);
  if (doc && depth >= DEPTH) return undefined;
  const out: Obj = {};
  for (const [k, x] of Object.entries(v)) {
    if (doc && LEFT_OUT.has(k)) continue;
    if (k === 'comments' && isThreads(x)) continue;
    let y = x;
    if (doc && (k === 'slides' || k === 'layouts') && Array.isArray(x)) {
      y = x.map(s => {
        if (!isObj(s)) return s;
        const slide = { ...s };
        for (const f of OF_A_SLIDE) delete slide[f];
        return slide;
      });
    }
    if (doc && k === 'assets' && isObj(x)) y = assetsOf(x, new Set(), depth + 1);
    y = strip(y, doc ? depth + 1 : depth, k === 'doc');
    if (y !== undefined || x === undefined) Object.defineProperty(out, k, { value: y, enumerable: true, writable: true, configurable: true });
  }
  return out;
}

const DATA_JSON = /^data:[\w.+/-]*json[^,]*,/i;

/**
 * The source of an embed may be an asset (`doc: 'asset:<key>'`): the document as JSON text, or
 * as a data URI of it. One that an embed names and that cannot be read is left out; the
 * embed keeps its picture. Any other asset is a picture or a font, and stays.
 */
function assetsOf(assets: Obj, sources: ReadonlySet<string>, depth: number): Obj {
  const out: Obj = {};
  for (const [k, a] of Object.entries(assets)) {
    let kept: unknown = a;
    const uri = typeof a === 'string' ? DATA_JSON.exec(a)?.[0] : undefined;
    if (typeof a === 'string' && (sources.has(k) || uri || /^\s*\{/.test(a))) {
      try {
        const text = uri ? a.slice(uri.length) : a;
        const v: unknown = JSON.parse(!uri ? text : /;base64,$/i.test(uri)
          ? new TextDecoder().decode(Uint8Array.from(atob(text), c => c.charCodeAt(0))) : decodeURIComponent(text));
        if (sources.has(k) || (isObj(v) && (isBento(v) || 'collab' in v))) {
          const clean = strip(v, depth, true);
          kept = clean === undefined ? undefined : JSON.stringify(clean);
        }
      } catch { if (sources.has(k)) kept = undefined; }
    }
    if (kept !== undefined) out[k] = kept;
  }
  return out;
}

/** A document as it is embedded: how it stands now, without its past or what is said about
 *  it. The file it came from keeps both. `less`: was there any? */
export function forEmbedding(doc: unknown): { doc: unknown; less: boolean } {
  const out = strip(doc, 0, true);
  return { doc: out, less: JSON.stringify(out) !== JSON.stringify(doc) };
}

/** `doc` with what a copy for somebody else leaves out taken out of every document in it. */
export function withoutEmbeddedHistory(doc: TypeDoc): TypeDoc {
  const sources = new Set<string>();
  const body = doc.body.map(b => {
    const e = b.embed;
    if (b.kind !== 'embed' || !isObj(e)) return b;
    if (typeof e.doc === 'string' && e.doc.startsWith('asset:')) sources.add(e.doc.slice(6));
    if (!isObj(e.doc)) return b;
    const { doc: src, ...rest } = e, clean = strip(src, 0, true);
    return { ...b, embed: clean === undefined ? rest : { ...rest, doc: clean } };
  });
  return { ...doc, body, ...(doc.assets ? { assets: assetsOf(doc.assets, sources, 0) as Record<string, string> } : {}) };
}
