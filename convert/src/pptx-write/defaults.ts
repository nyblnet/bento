// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// What an element looks like where the deck does not say.
//
// The editor writes every field; a person or an agent writing the JSON by hand
// may leave out all but the required ones (schema/slides.json). The app draws
// such an element with what CSS falls back to, and the export draws the same:
// the values below are what slides/src/render.ts shows, read off the page.
// Filled in ONE place, before any writer runs, so a writer may rely on its
// input being whole. A value that is there is never touched.

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

const TEXT = {
  fontSize: 16, fontWeight: 400, color: '#1E2A3A', align: 'left', valign: 'top', lineHeight: 1.2,
}

/** Lines the source asks for, before any wrapping. */
const lineCount = (html: string) => 1 + (html.trim().replace(/(<\/(p|div|li|h[12]|ul|ol)>\s*)+$/i, '').match(/<br\b|<\/(p|div|li|h[12])>|\n/gi) ?? []).length

export function withDefaults<E extends object>(
  raw: E,
  deck: { size: { width: number; height: number }; theme: { fontFamily: string } },
): E {
  const e = { ...raw } as Record<string, unknown>
  const type = e.type
  const fill = (values: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(values)) if (typeof e[k] !== typeof v || (typeof v === 'number' && !num(e[k]))) e[k] = v
  }
  fill({ x: 0, y: 0, rotation: 0, opacity: 1 })
  if (type === 'text' || type === 'code') {
    if (typeof e.html !== 'string' && type === 'text') e.html = ''
    fill({ ...TEXT, fontFamily: type === 'code' ? (deck.theme as { codeFontFamily?: string }).codeFontFamily ?? 'Courier New' : '' })
  }
  if (type === 'shape') fill({ strokeWidth: 0, stroke: 'transparent', radius: 0 })
  if (type === 'image') fill({ fit: 'fill', radius: 0 })
  if (type === 'media') fill({ fit: 'contain', radius: 0 })

  // No size: text and tables take the rest of the slide's width, a chart or a
  // picture the browser's 300 × 150, a shape nothing (the app draws none).
  const rest = Math.max(1, deck.size.width - (e.x as number))
  const flowing = type === 'text' || type === 'code' || type === 'table'
  if (!num(e.w)) e.w = type === 'shape' ? 0 : flowing ? rest : 300
  if (!num(e.h)) {
    const line = (e.fontSize as number) * (e.lineHeight as number)
    e.h = type === 'shape' ? 0
      : type === 'text' || type === 'code' ? Math.ceil(line * lineCount(String((type === 'text' ? e.html : e.content) ?? '')))
        : type === 'table' ? 40 * Math.max(1, (e.rows as unknown[] | undefined)?.length ?? 1) : 150
  }
  return e as E
}
