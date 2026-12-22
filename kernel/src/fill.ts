// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors

/**
 * Fill `{name}` placeholders in `template`, in ONE pass over the template.
 *
 * An inserted value is never read again. Filling one name at a time over the
 * running result (`out.replaceAll('{a}', a).replaceAll('{b}', b)`) rescans what
 * it just inserted, so a value that contains "{b}" has b spliced into it. Values
 * are display names, file names, column names: text other people choose, who
 * could then change what a sentence says about someone else.
 *
 * A placeholder with no var of its own stays as written, so "{constructor}"
 * never resolves through the prototype. The replacer is a function so `$&` and
 * the other replacement patterns in a value stay literal.
 */
export function fill(template: string, vars: Record<string, unknown>): string {
  return template.replace(/\{([^{}]*)\}/g, (whole, name: string) =>
    Object.hasOwn(vars, name) ? String(vars[name]) : whole)
}
