// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * The highest clock an op or a register may have. One rule for every copy, whatever its
 * own clock: when it depended on that, copies disagreed about what counts. No honest
 * workbook comes near it. An edit with a made-up clock moves everybody's past it, and
 * there is room above, unless it is made up to be the very highest (dash-collab.md §6.5a).
 */
export const MAX_L = 2 ** 50
