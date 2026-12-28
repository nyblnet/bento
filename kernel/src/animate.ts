// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// High-level Promise + CancellationHandle primitives layered on kernel/src/anim.ts.
// Covers the 90% finite/sequential/scalar/style animation cases while sharing the
// exact same rAF / manual-test ticker (`anim.tick`, `anim.setTimeScale`).

import { anim, ease, lerper, type TweenVars } from './anim.ts'

/**
 * What an animation leaves behind when cancelled early (e.g. mid-flight or during delay):
 *
 * - `'settle'` (default): Jump straight to `to` and run `onSettle()`. Use when stopping
 *   early, but the UI must still land on its destination (e.g. toggling reduced motion or
 *   advancing slides so elements are never stranded half-way at `opacity: 0`).
 *
 * - `'discard'`: Stop immediately without writing either `from` or `to`, and skip
 *   `onSettle()`. Use when the host is being torn down or immediately replaced by another
 *   state (e.g. unmounting a chart whose container is about to be emptied, or jumping
 *   straight from step A to step B where painting A's final frame would flash or waste work).
 *
 * - `'revert'`: Actively restore the starting / pre-animation state by calling `onRevert()`
 *   (or `onUpdate(from)` / `snap(0)`), and skip `onSettle()`. Use when the animation was a
 *   temporary preview on a live element that stays on screen and must return to how it
 *   looked before (e.g. pointer leaving an inspector hover preview).
 */
export type CancelMode = 'settle' | 'discard' | 'revert'

export interface Tick {
  /** Seconds elapsed since the animation started (excludes delay), scaled by timeScale. */
  readonly elapsed: number
  /** Frame delta in seconds (clamped, scaled by timeScale). */
  readonly dt: number
  /** Linear progress in [0, 1] (0 for unbounded frame loops). */
  readonly progress: number
  /** Eased progress (may overshoot > 1 for 'spring'). */
  readonly eased: number
  /** Total duration in seconds (Infinity for unbounded frame loops). */
  readonly duration: number
}

export interface AnimationResult {
  readonly cancelled: boolean
  readonly mode?: CancelMode
}

export interface CancellationHandle {
  readonly cancelled: boolean
  /** Effective cancel mode once cancelled ('settle' by default). */
  readonly mode: CancelMode | undefined
  /** Cancel this handle (and any children). Default mode is 'settle'. */
  cancel(mode?: CancelMode): void
  /**
   * Subscribe to cancellation. Listeners receive the explicit mode passed to
   * cancel() (undefined if omitted) so animations can honor their own
   * `onCancelMode` unless the caller explicitly forced a mode.
   */
  onCancelled(fn: (mode: CancelMode | undefined) => void): () => void
  /** Spawn a child handle cancelled automatically when this parent cancels. */
  child(): CancellationHandle
}

export interface AnimationHandle extends CancellationHandle, PromiseLike<AnimationResult> {
  readonly handle: CancellationHandle
  readonly promise: Promise<AnimationResult>
}

export interface AnimateOptions<T> {
  duration?: number
  delay?: number
  ease?: string | ((t: number) => number)
  /** Custom interpolator; defaults to numeric lerp, CSS color/number lerper, or step at t=1. */
  lerp?: (from: T, to: T, eased: number) => T
  onUpdate: (value: T, tick: Tick) => void
  /** Runs after normal completion AND on 'settle' cancel (skipped on 'discard' / 'revert'). */
  onSettle?: () => void
  /** Custom revert hook for 'revert' cancel (defaults to onUpdate(from, tick0)). */
  onRevert?: () => void
  /** Paint `from` immediately at call time even if `delay > 0` (default: false). */
  immediate?: boolean
  /** Default mode when cancel() is called without an explicit mode (default: 'settle'). */
  onCancelMode?: CancelMode
  parent?: CancellationHandle
  /** Wall-clock safety net (ms past delay+duration, or true = 800ms) for hidden/throttled tabs. */
  deadline?: boolean | number
}

export interface FramesOptions {
  parent?: CancellationHandle
  onStop?: (cancelled: boolean, mode?: CancelMode) => void
}

export interface StyleProps {
  opacity?: number
  x?: number
  y?: number
  scale?: number
  color?: string
  strokeDashoffset?: number
  attr?: Record<string, string | number>
  motionPath?: { path: string; speeds?: number[] }
}

export interface StyleAnimateOptions {
  duration?: number
  delay?: number
  ease?: string
  transformOrigin?: string
  onUpdate?: () => void
  onSettle?: () => void
  onRevert?: () => void
  onCancelMode?: CancelMode
  parent?: CancellationHandle
  deadline?: boolean | number
}

export interface RunContext {
  readonly handle: CancellationHandle
  readonly cancelled: boolean
  animate<T = number>(from: T, to: T, opts: Omit<AnimateOptions<T>, 'parent'>): Promise<void>
  animateStyle(
    target: Element,
    from: StyleProps | null,
    to: StyleProps,
    opts?: Omit<StyleAnimateOptions, 'parent'>,
  ): Promise<void>
  wait(seconds: number): Promise<void>
  frames(onTick: (tick: Tick, stop: () => void) => void, opts?: Omit<FramesOptions, 'parent'>): Promise<void>
  throwIfCancelled(): void
}

/**
 * Shared no-op teardown placeholder for unsubscribe / cleanup slots (`unsubTick`,
 * `unsubParent`, `clearDeadline`, and the return value of `onCancelled()` on an
 * already-cancelled handle). Keeping every slot non-null lets `cleanup()` invoke
 * and reset them unconditionally without `if` guards — even if cancellation fires
 * before registration finishes.
 *
 * Example (`frames()`):
 * ```ts
 * let unsubTick: () => void = NOOP_UNSUBSCRIBE
 * const cleanup = () => {
 *   unsubTick()                  // safe even if anim.onTick() was never called
 *   unsubTick = NOOP_UNSUBSCRIBE // idempotent if both stop() and cancel() fire
 * }
 * own.onCancelled(() => { cleanup(); ... })
 * if (opts.parent) {
 *   unsubParent = opts.parent.onCancelled((m) => own.cancel(m))
 * }
 * if (!finished) {
 *   unsubTick = anim.onTick((dt) => { ... })
 * }
 * ```
 */
const NOOP_UNSUBSCRIBE = () => {}

/** Create a standalone CancellationHandle, optionally linked to a parent handle. */
export function createHandle(parent?: CancellationHandle): CancellationHandle {
  let isCancelled = false
  let effectiveMode: CancelMode | undefined
  let storedExplicit: CancelMode | undefined
  const listeners = new Set<(mode: CancelMode | undefined) => void>()
  let unsubParent: (() => void) | undefined

  const triggerCancel = (explicitMode?: CancelMode) => {
    if (isCancelled) {
      return
    }
    isCancelled = true
    storedExplicit = explicitMode
    effectiveMode = explicitMode ?? 'settle'
    unsubParent?.()
    unsubParent = undefined
    const snap = [...listeners]
    listeners.clear()
    for (const fn of snap) {
      fn(storedExplicit)
    }
  }

  const handle: CancellationHandle = {
    get cancelled() {
      return isCancelled
    },
    get mode() {
      return effectiveMode
    },
    cancel(mode?: CancelMode) {
      triggerCancel(mode)
    },
    onCancelled(fn: (mode: CancelMode | undefined) => void) {
      if (isCancelled) {
        fn(storedExplicit)
        return NOOP_UNSUBSCRIBE
      }
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    child() {
      return createHandle(handle)
    },
  }

  if (parent) {
    unsubParent = parent.onCancelled((explicitMode) => triggerCancel(explicitMode))
  }

  return handle
}

function makeAnimationHandle(handle: CancellationHandle, promise: Promise<AnimationResult>): AnimationHandle {
  return {
    handle,
    promise,
    get cancelled() {
      return handle.cancelled
    },
    get mode() {
      return handle.mode
    },
    cancel(mode?: CancelMode) {
      handle.cancel(mode)
    },
    onCancelled(fn: (mode: CancelMode | undefined) => void) {
      return handle.onCancelled(fn)
    },
    child() {
      return handle.child()
    },
    then<TResult1 = AnimationResult, TResult2 = never>(
      onfulfilled?: ((value: AnimationResult) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
    ): Promise<TResult1 | TResult2> {
      return promise.then(onfulfilled, onrejected)
    },
  }
}

function armDeadline(
  deadline: boolean | number | undefined,
  totalSeconds: number,
  onExpire: () => void,
): () => void {
  if (!deadline || anim.isManual) {
    return NOOP_UNSUBSCRIBE
  }
  const graceMs = typeof deadline === 'number' ? Math.max(0, deadline) : 800
  const ms = Math.max(0, totalSeconds * 1000 + graceMs)
  const id = setTimeout(onExpire, ms)
  return () => clearTimeout(id)
}

function resolveEase(e?: string | ((t: number) => number)): (t: number) => number {
  if (typeof e === 'function') {
    return e
  }
  const name = e ?? 'power1.out'
  return (t) => ease(name, t)
}

function defaultLerp<T>(from: T, to: T): (t: number) => T {
  if (typeof from === 'number' && typeof to === 'number') {
    return (t) => (from + (to - from) * t) as T
  }
  if (typeof from === 'string' && typeof to === 'string') {
    const fn = lerper(from, to)
    return (t) => String(fn(t)) as T
  }
  return (t) => (t < 1 ? from : to)
}

/**
 * Animate a value `from -> to` on anim's shared ticker. Resolves (never rejects)
 * with `{ cancelled, mode? }`. Default cancel mode is `'settle'`.
 */
export function animate<T = number>(from: T, to: T, opts: AnimateOptions<T>): AnimationHandle {
  const own = createHandle()
  const dur = Math.max(opts.duration ?? 0.5, 0)
  const delay = Math.max(opts.delay ?? 0, 0)
  const easeFn = resolveEase(opts.ease)
  const interp = opts.lerp ? (t: number) => opts.lerp!(from, to, t) : defaultLerp(from, to)
  const defaultMode: CancelMode = opts.onCancelMode ?? 'settle'

  let unsubTick: () => void = NOOP_UNSUBSCRIBE
  let unsubParent: () => void = NOOP_UNSUBSCRIBE
  let clearDeadline: () => void = NOOP_UNSUBSCRIBE
  let finished = false
  let resolvePromise!: (res: AnimationResult) => void

  const promise = new Promise<AnimationResult>((resolve) => {
    resolvePromise = resolve
  })

  const cleanup = () => {
    unsubTick()
    unsubTick = NOOP_UNSUBSCRIBE
    unsubParent()
    unsubParent = NOOP_UNSUBSCRIBE
    clearDeadline()
    clearDeadline = NOOP_UNSUBSCRIBE
  }

  const settleWithCancel = (explicitMode: CancelMode | undefined) => {
    if (finished) {
      return
    }
    finished = true
    cleanup()
    const mode = explicitMode ?? defaultMode
    if (mode === 'settle') {
      opts.onUpdate(to, { elapsed: dur, dt: 0, progress: 1, eased: easeFn(1), duration: dur })
      opts.onSettle?.()
    } else if (mode === 'revert') {
      if (opts.onRevert) {
        opts.onRevert()
      } else {
        opts.onUpdate(from, { elapsed: 0, dt: 0, progress: 0, eased: easeFn(0), duration: dur })
      }
    }
    resolvePromise({ cancelled: true, mode })
  }

  own.onCancelled((explicitMode) => settleWithCancel(explicitMode))

  if (opts.parent) {
    unsubParent = opts.parent.onCancelled((explicitMode) => own.cancel(explicitMode))
  }

  if (finished) {
    return makeAnimationHandle(own, promise)
  }

  if (dur <= 0 && delay <= 0) {
    finished = true
    cleanup()
    const endEased = easeFn(1)
    const endVal = endEased === 1 ? to : interp(endEased)
    opts.onUpdate(endVal, { elapsed: 0, dt: 0, progress: 1, eased: endEased, duration: 0 })
    opts.onSettle?.()
    resolvePromise({ cancelled: false })
    return makeAnimationHandle(own, promise)
  }

  if (opts.immediate) {
    const startEased = easeFn(0)
    opts.onUpdate(startEased === 0 ? from : interp(startEased), {
      elapsed: 0,
      dt: 0,
      progress: 0,
      eased: startEased,
      duration: dur,
    })
    if (finished) {
      return makeAnimationHandle(own, promise)
    }
  }

  let remDelay = delay
  let elapsed = 0

  clearDeadline = armDeadline(opts.deadline, delay + dur, () => own.cancel('settle'))

  unsubTick = anim.onTick((dt) => {
    if (finished) {
      return
    }
    let stepDt = dt
    if (remDelay > 0) {
      remDelay -= stepDt
      if (remDelay > 0) {
        return
      }
      stepDt = -remDelay
      remDelay = 0
    }
    elapsed += stepDt
    const progress = dur > 0 ? Math.min(elapsed / dur, 1) : 1
    const done = progress >= 1
    const eased = easeFn(progress)
    const val = done && eased === 1 ? to : interp(eased)
    opts.onUpdate(val, {
      elapsed: Math.min(elapsed, dur),
      dt: stepDt,
      progress,
      eased,
      duration: dur,
    })
    if (finished) {
      return
    }
    if (done) {
      finished = true
      cleanup()
      opts.onSettle?.()
      resolvePromise({ cancelled: false })
    }
  })

  return makeAnimationHandle(own, promise)
}

/** Clock-synced sleep on anim's ticker (obeys anim.tick / setTimeScale). */
export function wait(seconds: number, parent?: CancellationHandle): AnimationHandle {
  const own = createHandle()
  const dur = Math.max(seconds, 0)
  let rem = dur
  let unsubTick: () => void = NOOP_UNSUBSCRIBE
  let unsubParent: () => void = NOOP_UNSUBSCRIBE
  let finished = false
  let resolvePromise!: (res: AnimationResult) => void

  const promise = new Promise<AnimationResult>((resolve) => {
    resolvePromise = resolve
  })

  const cleanup = () => {
    unsubTick()
    unsubTick = NOOP_UNSUBSCRIBE
    unsubParent()
    unsubParent = NOOP_UNSUBSCRIBE
  }

  own.onCancelled((explicitMode) => {
    if (finished) {
      return
    }
    finished = true
    cleanup()
    resolvePromise({ cancelled: true, mode: explicitMode ?? 'settle' })
  })

  if (parent) {
    unsubParent = parent.onCancelled((explicitMode) => own.cancel(explicitMode))
  }

  if (finished) {
    return makeAnimationHandle(own, promise)
  }

  if (dur <= 0) {
    finished = true
    cleanup()
    resolvePromise({ cancelled: false })
    return makeAnimationHandle(own, promise)
  }

  unsubTick = anim.onTick((dt) => {
    if (finished) {
      return
    }
    rem -= dt
    if (rem <= 0) {
      finished = true
      cleanup()
      resolvePromise({ cancelled: false })
    }
  })

  return makeAnimationHandle(own, promise)
}

/**
 * Unbounded per-frame callback riding anim's shared ticker. Calls `onTick(tick, stop)`
 * every frame until `stop()` is called or the handle is cancelled.
 */
export function frames(
  onTick: (tick: Tick, stop: () => void) => void,
  opts: FramesOptions = {},
): AnimationHandle {
  const own = createHandle()
  let elapsed = 0
  let unsubTick: () => void = NOOP_UNSUBSCRIBE
  let unsubParent: () => void = NOOP_UNSUBSCRIBE
  let finished = false
  let resolvePromise!: (res: AnimationResult) => void

  const promise = new Promise<AnimationResult>((resolve) => {
    resolvePromise = resolve
  })

  const cleanup = () => {
    unsubTick()
    unsubTick = NOOP_UNSUBSCRIBE
    unsubParent()
    unsubParent = NOOP_UNSUBSCRIBE
  }

  const stop = () => {
    if (finished) {
      return
    }
    finished = true
    cleanup()
    opts.onStop?.(false)
    resolvePromise({ cancelled: false })
  }

  own.onCancelled((explicitMode) => {
    if (finished) {
      return
    }
    finished = true
    cleanup()
    const mode = explicitMode ?? 'settle'
    opts.onStop?.(true, mode)
    resolvePromise({ cancelled: true, mode })
  })

  if (opts.parent) {
    unsubParent = opts.parent.onCancelled((explicitMode) => own.cancel(explicitMode))
  }

  if (!finished) {
    unsubTick = anim.onTick((dt) => {
      if (finished) {
        return
      }
      elapsed += dt
      onTick({ elapsed, dt, progress: 0, eased: 0, duration: Infinity }, stop)
    })
  }

  return makeAnimationHandle(own, promise)
}

/**
 * Cancellation-aware wrapper over low-level `anim.to` / `anim.fromTo` for DOM
 * style/transform/SVG channels. Guarantees `'settle'` (default) jumps to `to`
 * even if cancelled during delay, `'revert'` returns to `from`, and `'discard'` kills.
 */
export function animateStyle(
  target: Element,
  from: StyleProps | null,
  to: StyleProps,
  opts: StyleAnimateOptions = {},
): AnimationHandle {
  const own = createHandle()
  const defaultMode: CancelMode = opts.onCancelMode ?? 'settle'
  let unsubParent: () => void = NOOP_UNSUBSCRIBE
  let clearDeadline: () => void = NOOP_UNSUBSCRIBE
  let finished = false
  let resolvePromise!: (res: AnimationResult) => void

  const promise = new Promise<AnimationResult>((resolve) => {
    resolvePromise = resolve
  })

  const cleanup = () => {
    unsubParent()
    unsubParent = NOOP_UNSUBSCRIBE
    clearDeadline()
    clearDeadline = NOOP_UNSUBSCRIBE
  }

  const vars: TweenVars = {
    ...(to as Record<string, unknown>),
    duration: opts.duration,
    delay: opts.delay,
    ease: opts.ease,
    transformOrigin: opts.transformOrigin,
    onUpdate: opts.onUpdate,
    onComplete: () => {
      if (finished) {
        return
      }
      finished = true
      cleanup()
      opts.onSettle?.()
      resolvePromise({ cancelled: false })
    },
  }

  const buildTween = () =>
    from !== null
      ? anim.fromTo(target, from as Record<string, unknown>, vars)
      : anim.to(target, vars)

  if (opts.parent?.cancelled) {
    // Handle pre-cancelled parent before launching a tween unless we need snap()
    let preMode: CancelMode = defaultMode
    const probe = opts.parent.onCancelled((explicitMode) => {
      preMode = explicitMode ?? defaultMode
    })
    probe()
    own.onCancelled(() => {})
    own.cancel(preMode)
    finished = true
    if (preMode === 'settle') {
      buildTween().snap(1)
      opts.onSettle?.()
    } else if (preMode === 'revert') {
      if (opts.onRevert) {
        opts.onRevert()
      } else if (from !== null) {
        buildTween().snap(0)
      }
    }
    resolvePromise({ cancelled: true, mode: preMode })
    return makeAnimationHandle(own, promise)
  }

  const tw = buildTween()
  const dur = Math.max(opts.duration ?? 0.5, 0.0001)
  const delay = Math.max(opts.delay ?? 0, 0)

  own.onCancelled((explicitMode) => {
    if (finished) {
      return
    }
    finished = true
    cleanup()
    const mode = explicitMode ?? defaultMode
    if (mode === 'settle') {
      tw.snap(1)
      opts.onSettle?.()
    } else if (mode === 'revert') {
      if (opts.onRevert) {
        tw.kill()
        opts.onRevert()
      } else {
        tw.snap(0)
      }
    } else {
      tw.kill()
    }
    resolvePromise({ cancelled: true, mode })
  })

  if (opts.parent) {
    unsubParent = opts.parent.onCancelled((explicitMode) => own.cancel(explicitMode))
  }

  if (!finished) {
    clearDeadline = armDeadline(opts.deadline, delay + dur, () => own.cancel('settle'))
  }

  return makeAnimationHandle(own, promise)
}

class CancelSentinel {
  readonly mode: CancelMode
  constructor(mode: CancelMode) {
    this.mode = mode
  }
}

function awaitOrThrow(p: AnimationHandle): Promise<void> {
  return p.promise.then((res) => {
    if (res.cancelled) {
      throw new CancelSentinel(res.mode ?? 'settle')
    }
  })
}

/**
 * Run an async animation sequence under a single CancellationHandle.
 * Every `ctx.*` step automatically aborts via an internal cancel sentinel on
 * cancellation (so `try { ... } finally { ... }` cleanup always runs and zero
 * unhandled rejections escape). Real errors still reject as usual.
 */
export function run(body: (ctx: RunContext) => Promise<void>): AnimationHandle
export function run(
  parent: CancellationHandle | undefined,
  body: (ctx: RunContext) => Promise<void>,
): AnimationHandle
export function run(
  parentOrBody: CancellationHandle | undefined | ((ctx: RunContext) => Promise<void>),
  maybeBody?: (ctx: RunContext) => Promise<void>,
): AnimationHandle {
  const parent = typeof parentOrBody === 'function' ? undefined : parentOrBody
  const body = typeof parentOrBody === 'function' ? parentOrBody : maybeBody!

  const scope = createHandle()
  let unsubParent: (() => void) | undefined
  if (parent) {
    unsubParent = parent.onCancelled((explicitMode) => scope.cancel(explicitMode))
  }

  const detach = () => {
    unsubParent?.()
    unsubParent = undefined
  }

  if (scope.cancelled) {
    detach()
    return makeAnimationHandle(
      scope,
      Promise.resolve({ cancelled: true, mode: scope.mode ?? 'settle' }),
    )
  }

  const ctx: RunContext = {
    handle: scope,
    get cancelled() {
      return scope.cancelled
    },
    animate(from, to, opts) {
      return awaitOrThrow(animate(from, to, { ...opts, parent: scope }))
    },
    animateStyle(target, from, to, opts) {
      return awaitOrThrow(animateStyle(target, from, to, { ...opts, parent: scope }))
    },
    wait(seconds) {
      return awaitOrThrow(wait(seconds, scope))
    },
    frames(onTick, opts) {
      return awaitOrThrow(frames(onTick, { ...opts, parent: scope }))
    },
    throwIfCancelled() {
      if (scope.cancelled) {
        throw new CancelSentinel(scope.mode ?? 'settle')
      }
    },
  }

  const promise = (async (): Promise<AnimationResult> => {
    try {
      await body(ctx)
      detach()
      if (scope.cancelled) {
        return { cancelled: true, mode: scope.mode ?? 'settle' }
      }
      return { cancelled: false }
    } catch (err) {
      detach()
      if (err instanceof CancelSentinel) {
        return { cancelled: true, mode: err.mode }
      }
      scope.cancel('discard')
      throw err
    }
  })()

  return makeAnimationHandle(scope, promise)
}
