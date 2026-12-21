// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A page's shapes, ready to be routed between: found by id, and found near a
// box. The canvas keeps its own, live; this is for drawing a page once (the
// still in a saved file, a paste).

import { isShape, type Box, type Edge, type Item, type Routed, type Shape } from './model.ts'
import { routeEdge } from './router.ts'
import { boundsOf } from './router2.ts'
import { Grid } from './spatial.ts'

/** A router for these items, by the rules of the drawing they are drawn in. */
export function routerFor(items: readonly Item[], router: number): (e: Edge) => Routed {
  const shapes = new Map<string, Shape>()
  const grid = new Grid()
  for (const s of items) if (isShape(s)) { shapes.set(s.id, s); grid.set(s.id, boundsOf(s)) }
  const near = (box: Box): Shape[] => grid.query(box).map((id) => shapes.get(id)!)
  return (e) => routeEdge(e, (id) => shapes.get(id), router, near)
}
