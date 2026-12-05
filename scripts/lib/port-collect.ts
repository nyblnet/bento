// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Post messages on a port and collect what comes back, for the port protocol rigs
// (scripts/test-identityport.ts, scripts/test-docstore-port.ts).
//
//   const got = await collect(port, [req(1, 'list'), 'junk'], 60)
//
// It returns as soon as every message posted has an answer: `msgs.length`
// replies carrying ids that were sent. Until then it waits the whole window
// (`ms`), as the rigs always did. So a row that expects a message to go
// unanswered (a drop, a closed session) still listens for the full window, and
// a late answer inside it is still caught; only a row whose every message is
// answered stops early. After the last answer it lets the event loop turn once
// more, so a second answer posted with it is collected too.

const turn = () => new Promise<void>((r) => setImmediate(r))

export async function collect<T = unknown>(port: MessagePort, msgs: unknown[], ms: number): Promise<T[]> {
  const got: T[] = []
  const ids = new Set(msgs.map((m) => (m && typeof m === 'object' && !Array.isArray(m) ? (m as { id?: unknown }).id : undefined)).filter((id) => id !== undefined))
  let answered = 0
  let all: () => void = () => {}
  const done = new Promise<void>((r) => { all = r })
  const fn = (e: MessageEvent) => {
    got.push(e.data as T)
    const id = e.data && typeof e.data === 'object' ? (e.data as { id?: unknown }).id : undefined
    if (ids.has(id) && ++answered >= msgs.length) all()
  }
  port.addEventListener('message', fn)
  port.start()
  for (const m of msgs) port.postMessage(m)
  let timer: ReturnType<typeof setTimeout> | undefined
  const window = new Promise<'window'>((r) => { timer = setTimeout(() => r('window'), ms) })
  const how = await Promise.race([window, done.then(() => 'answered' as const)])
  clearTimeout(timer)
  if (how === 'answered') await turn()
  port.removeEventListener('message', fn)
  return got
}

/**
 * The control for collect(): a fake host answering on a fresh channel. Returns what
 * each case collected and how long it took, for the rig to assert. "Late" is
 * LATE_MS after the request; the window `ms` is given far longer (the rigs pass
 * 400), so a busy machine cannot make the control itself late:
 *   late: one message, answered late: must be collected (an "expects nothing"
 *         row would go red on it);
 *   partial: two messages, one answered at once and one late: both
 *         collected (no early stop while one is unanswered);
 *   prompt: two messages answered at once: both collected, well before the window;
 *   stray: one message answered late, after a reply carrying an id
 *         never sent: both collected (only answers to sent ids end the wait).
 */
const LATE_MS = 20
export async function collectControl(make: (id: number) => unknown, reply: (m: unknown) => unknown, ms: number) {
  async function run(msgs: unknown[], lateIds: Set<unknown>, stray = false) {
    const ch = new MessageChannel()
    ch.port1.addEventListener('message', (e: MessageEvent) => {
      const answer = reply(e.data)
      if (stray) ch.port1.postMessage(reply(make(999)))
      if (lateIds.has((e.data as { id?: unknown }).id)) setTimeout(() => ch.port1.postMessage(answer), LATE_MS)
      else ch.port1.postMessage(answer)
    })
    ch.port1.start()
    const t0 = performance.now()
    const got = await collect(ch.port2, msgs, ms)
    const took = performance.now() - t0
    ch.port1.close(); ch.port2.close()
    return { got: got.length, took }
  }
  return {
    late: await run([make(1)], new Set([1])),
    partial: await run([make(1), make(2)], new Set([2])),
    prompt: await run([make(1), make(2)], new Set()),
    stray: await run([make(1)], new Set([1]), true),
  }
}
