import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import './stage.css'
import { checkSeam, Stopped } from './act'
import { createAct } from './act-create'
import { Cursor, ripple as spawnRipple, type CursorKind } from './cursor'
import { Keycaps, type Keys } from './keys'
import { LookContext, type Layout, type Theme } from './looks'
import { nameOf, rectOf, thumb, type Point, type Target } from './measure'
import { StillContext, useReducedMotion } from './reduced-motion'
import { useFit, useSettling, useTargetRects } from './stage-measure'
import type { Play, StageProps } from './stage-props'
import { clamp, easeInOutCubic, isDev, warn } from './util'

// The stage: fits a design-size scene into its container, runs the script
// while it is on screen, and draws the cursor and keycaps over the scene.
// The script API is act.ts, the cursor cursor.tsx, measuring measure.ts and
// the look context looks.ts.

const NONE = {}

export function Stage<S extends object>({
  width,
  height,
  initial = NONE as S,
  script,
  poster,
  cursor,
  hover,
  play: playProp = 'loop',
  compact,
  keys: keysAt = 'bottom',
  palette = 'accent',
  greys,
  fidelity = 'standard',
  specimen,
  unframed,
  speed: speedProp = 1,
  accent,
  tokens,
  ground,
  fill: fillProp = false,
  theme: themeProp = 'light',
  className,
  children,
}: StageProps<S>) {
  // Hover scripts can hold their ending without returning to the start.
  // On touch, play once rather than assuming the script has a loop seam.
  const play: Play = playProp === 'hover' && typeof window !== 'undefined' && window.matchMedia('(hover: none)').matches ? 'once' : playProp
  const [layout, setLayout] = useState<Layout>('wide')
  const layoutRef = useRef(layout)
  layoutRef.current = layout
  // Where the cursor rests, for the layout showing
  const restAt = (): Target => {
    const at = cursor!.at
    return typeof at === 'object' && 'wide' in at ? at[layoutRef.current] : at
  }
  const [grows, setGrows] = useState(false)
  const designW = layout === 'compact' && compact ? compact.width : width
  const designH = layout === 'compact' && compact ? compact.height : height

  const fitRef = useRef<HTMLDivElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const cursorRef = useRef<HTMLDivElement>(null)
  const reduced = useReducedMotion()
  const still = !script || reduced

  const [state, setState] = useState<S>(() => (still && poster ? poster : initial))
  const stateRef = useRef(state)
  stateRef.current = state
  const [scale, setScale] = useState(1)
  const scaleRef = useRef(1)
  scaleRef.current = scale
  // film.mjs can slow every stage down (--slow) and film any stage dark (--dark)
  const film = typeof window === 'undefined' ? {} : ((window as unknown as { __stageshow?: { slow?: number; theme?: Theme } }).__stageshow ?? {})
  const speed = speedProp / (film.slow ?? 1)
  const theme = film.theme ?? themeProp
  const [kind, setKind] = useState<CursorKind>(cursor?.kind ?? 'pointer')
  // A ring that spreads from the click point and fades, drawn under the cursor
  const ripple = (at: Point) => {
    const root = rootRef.current
    if (!root || reduced) return
    spawnRipple(root, at)
  }
  const kindRef = useRef(kind)
  kindRef.current = kind
  const [keys, setKeys] = useState<Keys>({ id: 0, caps: [], show: false, down: false })
  const [lastKeys, setLastKeys] = useState<Keys | null>(null)
  const keysRef = useRef(keys)
  keysRef.current = keys
  const pos = useRef<Point>({ x: 0, y: 0 })
  // The cursor's kind follows what's under it after every commit too, so a
  // hand doesn't linger when the link it was over slides away. Not mid-drag:
  // the drag owns the kind until release.
  const autoRef = useRef<((p: Point) => void) | null>(null)
  const [inset, setInset] = useState(0)
  const autoUsed = useRef(false)
  const dragging = useRef(false)
  const hovered = useRef<Element | null>(null)

  useFit(fitRef, width, compact, fillProp, { setLayout, setGrows, setScale, setInset })
  const { remeasure, rectFor } = useTargetRects(rootRef, scaleRef)
  const settling = useSettling(layout)

  // When the cursor last did something; while a script plays, a cursor that
  // has sat still for longer than `idle` fades out until its next move
  const active = useRef(0)
  // Each loop: when it began, whether the cursor has moved yet, and (learned
  // from the first run) how long it waits before its first move
  const loopAt = useRef(0)
  const moved = useRef(false)
  const firstMove = useRef<number | null>(null)
  const place = useCallback((p: Point) => {
    if (loopAt.current && !moved.current && Math.hypot(p.x - pos.current.x, p.y - pos.current.y) > 0.5) {
      moved.current = true
      firstMove.current ??= performance.now() - loopAt.current
    }
    pos.current = p
    active.current = performance.now()
    const el = cursorRef.current
    if (!el) return
    el.style.transform = `translate(${p.x}px, ${p.y}px)`
    el.removeAttribute('data-idle')
  }, [])

  const resolve = useCallback((t: Target): Point => {
    // One target per layout, as cursor.at takes it
    if (typeof t === 'object' && t !== null && 'wide' in t) t = (layoutRef.current === 'compact' ? t.compact : t.wide)
    const name = nameOf(t)
    if (name === null) return t as Point
    const root = rootRef.current
    const el = root?.querySelector<HTMLElement>(`[data-target="${name}"]`)
    if (!root || !el) {
      warn(`no element with data-target="${name}"`)
      return pos.current
    }
    const r = rectOf(root, el, scaleRef.current)
    // A name alone, or { at } without x and y, aims at the middle
    const f = typeof t === 'string' ? { x: 0.5, y: 0.5 } : { x: (t as { x?: number }).x ?? 0.5, y: (t as { y?: number }).y ?? 0.5 }
    return { x: r.x + r.width * f.x, y: r.y + r.height * f.y }
  }, [])

  // Stills have no script to hover things, so mark them here.
  useLayoutEffect(() => {
    if (!still || !hover) return
    const root = rootRef.current
    hover.forEach((name) => root?.querySelector(`[data-target="${name}"]`)?.setAttribute('data-hover', ''))
  })

  // Rest the cursor at its start point, unless a script is running: then the
  // cursor is mid-story, and a resize must not send it back to rest
  useLayoutEffect(() => {
    if (cursor && !loopAt.current) place(resolve(restAt()))
  }, [scale, layout]) // eslint-disable-line react-hooks/exhaustive-deps

  // Back to the start. `glide` (a hover stage settling as the pointer leaves)
  // lets the scene's own transitions carry it back and walks the cursor home;
  // otherwise everything jumps, since nobody is watching.
  const glideId = useRef(0)
  const resetFrame = useRef(0)
  const cancelReset = useCallback(() => {
    ++glideId.current
    cancelAnimationFrame(resetFrame.current)
    resetFrame.current = 0
    rootRef.current?.removeAttribute('data-settling')
  }, [])
  const reset = useCallback((glide = false) => {
    cancelReset()
    const id = glideId.current
    dragging.current = false
    setState(initial)
    setKind(cursor?.kind ?? 'pointer')
    setKeys((k) => ({ ...k, show: false, down: false }))
    setLastKeys(null)
    rootRef.current?.querySelectorAll('[data-hover],[data-pressed]').forEach((el) => {
      el.removeAttribute('data-hover')
      el.removeAttribute('data-pressed')
    })
    rootRef.current?.removeAttribute('data-mark')
    rootRef.current?.querySelectorAll<HTMLElement>('[data-scrolled]').forEach((el) => {
      el.scrollTop = 0
      el.removeAttribute('data-scrolled')
      thumb(el)
    })
    rootRef.current?.querySelectorAll('[data-scrolling]').forEach((el) => el.removeAttribute('data-scrolling'))
    cursorRef.current?.removeAttribute('data-pressed')
    hovered.current = null
    if (!cursor) return
    if (!glide) {
      resetFrame.current = requestAnimationFrame(() => {
        resetFrame.current = 0
        place(resolve(restAt()))
        autoRef.current?.(pos.current)
      })
      return
    }
    const root = rootRef.current
    root?.setAttribute('data-settling', '')
    resetFrame.current = requestAnimationFrame(() => {
      const from = { ...pos.current }
      const end = resolve(restAt())
      const ms = clamp(320 + Math.hypot(end.x - from.x, end.y - from.y) * 0.7, 380, 700)
      const t0 = performance.now()
      const step = () => {
        if (glideId.current !== id) return
        const t = Math.min(1, (performance.now() - t0) / ms)
        const e = easeInOutCubic(t)
        place({ x: from.x + (end.x - from.x) * e, y: from.y + (end.y - from.y) * e })
        if (t < 1) resetFrame.current = requestAnimationFrame(step)
        else {
          resetFrame.current = 0
          root?.removeAttribute('data-settling')
        }
      }
      step()
    })
  }, [layout]) // eslint-disable-line react-hooks/exhaustive-deps

  // Each run gets its own act (act-create.ts), bound to its own signal, so a
  // canceled run can never pick up the next run's signal and keep going.
  const makeAct = useMemo(
    () => (signal: AbortSignal) =>
      createAct<S>(signal, {
        rootRef, cursorRef, pos, hovered, kindRef, keysRef, dragging, autoUsed, autoRef, scaleRef,
        speed, layout, cursor, resolve, place, remeasure, ripple, setState, setKind, setKeys, setLastKeys,
      }),
    [resolve, place, speed, layout], // eslint-disable-line react-hooks/exhaustive-deps
  )

  // Run the loop only while the stage is on screen and the tab is visible.
  useEffect(() => {
    const stage = rootRef.current!
    if (still || !script) {
      reset()
      stage.removeAttribute('data-offscreen')
      setState(poster ?? initial)
      return cancelReset
    }
    // A changed script, layout or motion preference starts a fresh scene.
    // Cleanup only releases resources; it never schedules another reset.
    reset()
    const root = fitRef.current!
    let ctrl: AbortController | null = null
    let onScreen = false
    let hovering = false
    let done = false

    // Idle: a cursor waiting to start reads as a stuck one, so before its
    // first move it steps out of the shot. Once it has acted, resting to
    // watch the result is part of the story: only a long stillness fades it,
    // and never while it holds a press or rests on what it hovers.
    const idle = cursor?.idle ?? 4000
    const LEAD = 1200
    let idleTimer = 0
    let revealTimer = 0
    const watchIdle = () => {
      window.clearInterval(idleTimer)
      if (!cursor || idle === false) return
      active.current = performance.now()
      idleTimer = window.setInterval(() => {
        const el = cursorRef.current
        if (!el) return
        const now = performance.now()
        if (!moved.current) {
          // Later loops know when it moves and handle it in beginLoop
          if (firstMove.current === null && now - active.current > LEAD) el.setAttribute('data-idle', '')
          return
        }
        if (el.hasAttribute('data-pressed') || rootRef.current?.querySelector('[data-hover]')) active.current = now
        else if (now - active.current > idle) el.setAttribute('data-idle', '')
      }, 150)
    }
    const beginLoop = () => {
      loopAt.current = performance.now()
      moved.current = false
      window.clearTimeout(revealTimer)
      const el = cursorRef.current
      const wait = firstMove.current
      if (idle === false || !el || wait === null || wait <= LEAD) return
      // A long opening wait: out now, back in just before the first move
      el.setAttribute('data-idle', '')
      revealTimer = window.setTimeout(() => el.removeAttribute('data-idle'), wait - 400)
    }
    const unwatchIdle = () => {
      window.clearInterval(idleTimer)
      window.clearTimeout(revealTimer)
      loopAt.current = 0
      cursorRef.current?.removeAttribute('data-idle')
    }
    const finishIdle = () => {
      window.clearInterval(idleTimer)
      window.clearTimeout(revealTimer)
      // A completed once scene cannot move again. Keep a hovered/pressed
      // cursor visible, or finish its existing idle delay with one timeout.
      // There is no reason to poll the held ending forever.
      const el = cursorRef.current
      const held = () => el?.hasAttribute('data-pressed') || stage.querySelector('[data-hover]')
      if (!cursor || idle === false || !el || el.hasAttribute('data-idle') || held()) return
      const delay = (moved.current ? idle : LEAD) - (performance.now() - active.current)
      revealTimer = window.setTimeout(() => {
        if (!held()) el.setAttribute('data-idle', '')
      }, Math.max(0, delay))
    }

    const start = () => {
      if (ctrl || done || !onScreen || document.hidden) return
      if (play === 'hover' && !hovering) return
      cancelReset()
      if (cursor) place(resolve(restAt()))
      ctrl = new AbortController()
      const signal = ctrl.signal
      watchIdle()
      const act = makeAct(signal)
      ;(async () => {
        do {
          beginLoop()
          try {
            await script(act)
          } catch (e) {
            if (e instanceof Stopped) return
            // A real error in the script: report it once and stand the stage
            // down, so a later start() can run it again
            console.error('[stageshow] script error', e)
            ctrl = null
            unwatchIdle()
            return
          }
          if (play === 'loop' && isDev()) checkSeam(stateRef.current, initial, pos.current, cursor ? resolve(restAt()) : null)
        } while (play === 'loop' && !signal.aborted)
        // Once holds its end state for good; hover holds it until the pointer leaves.
        if (play === 'once' && !signal.aborted) {
          done = true
          finishIdle()
        }
      })()
    }
    const stop = (glide = false) => {
      unwatchIdle()
      if (!ctrl) return
      ctrl.abort()
      ctrl = null
      if (!done) reset(glide)
    }

    const markOffscreen = () => stage.toggleAttribute('data-offscreen', !onScreen || document.hidden)
    markOffscreen()
    const io = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting
      // Off screen its CSS animations pause too, so nothing runs out of view
      markOffscreen()
      onScreen ? start() : stop()
    })
    io.observe(root)
    const onVisibility = () => {
      markOffscreen()
      document.hidden ? stop() : start()
    }
    document.addEventListener('visibilitychange', onVisibility)
    const enter = () => {
      hovering = true
      start()
    }
    const leave = () => {
      hovering = false
      stop(true)
    }
    if (play === 'hover') {
      root.addEventListener('pointerenter', enter)
      root.addEventListener('pointerleave', leave)
    }
    return () => {
      io.disconnect()
      document.removeEventListener('visibilitychange', onVisibility)
      root.removeEventListener('pointerenter', enter)
      root.removeEventListener('pointerleave', leave)
      unwatchIdle()
      ctrl?.abort()
      ctrl = null
      autoRef.current = null
      cancelReset()
    }
  }, [still, script, makeAct, play, layout]) // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    if (cursor && !still && !dragging.current) autoRef.current?.(pos.current)
  }, [state]) // eslint-disable-line react-hooks/exhaustive-deps

  const look = useMemo(() => ({ theme, palette, fidelity, layout }), [theme, palette, fidelity, layout])
  const showCursor = cursor && (!script || !still || cursor.still)

  return (
    <div ref={fitRef} className={`ss-fit${className ? ` ${className}` : ''}`} style={{ maxWidth: grows ? undefined : width, height: designH * scale }}>
      <div
        ref={rootRef}
        className="ss-stage"
        data-specimen={specimen || undefined}
        data-unframed={unframed || undefined}
        data-still={still || undefined}
        data-placing={settling || undefined}
        data-theme={theme}
        data-palette={palette}
        data-greys={greys === 'cool' ? 'cool' : undefined}
        data-fidelity={fidelity}
        data-layout={layout}
        style={{
          width: designW,
          height: designH,
          marginLeft: inset || undefined,
          transform: `scale(${scale})`,
          ...tokens,
          ...(accent ? { ['--ss-accent' as string]: accent, ['--ss-accent-2' as string]: accent, ['--ss-accent-soft' as string]: `color-mix(in srgb, ${accent} 14%, transparent)` } : null),
        }}
      >
        {ground && (
          <div
            className="ss-ground"
            aria-hidden
            style={
              Array.isArray(ground)
                ? ({ ['--ss-orb-1' as string]: ground[0], ['--ss-orb-2' as string]: ground[1], ...(ground[2] ? { ['--ss-orb-3' as string]: ground[2] } : null) } as CSSProperties)
                : undefined
            }
          />
        )}
        <StillContext.Provider value={still}>
          <LookContext.Provider value={look}>{children(state, rectFor, layout)}</LookContext.Provider>
        </StillContext.Provider>
        {script && <Keycaps rows={[lastKeys, keys]} at={typeof keysAt === 'string' ? keysAt : keysAt[layout]} />}
        {showCursor && <Cursor cursorRef={cursorRef} style={cursor!.style} kind={kind} />}
      </div>
    </div>
  )
}
