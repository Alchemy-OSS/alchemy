import type { CursorKind } from './cursor'
import type { Point } from './measure'

// Kind from what's under the cursor, as a real one works: any element
// marked data-cursor="hand" | "ibeam" | ... sets the kind while the cursor
// is over it, switching the moment it crosses the edge. Stages that mark
// nothing keep the kind the script sets.
// Returns null when the stage marks nothing and so keeps the script's kind.
export function cursorKindUnder(root: HTMLElement, p: Point, autoUsed: { current: boolean }): CursorKind | null {
  const marked = root.querySelectorAll<HTMLElement>('[data-cursor]')
  // A stage that never marks anything keeps the script's kind. One that
  // did falls back to the pointer once its marked elements are gone, so
  // a hand doesn't outlive the thing it was over.
  if (!marked.length && !autoUsed.current) return null
  if (marked.length) autoUsed.current = true
  const box = root.getBoundingClientRect()
  const s = box.width / root.offsetWidth || 1
  // What it shows over anything unmarked: the pointer, or the stage's own
  // base kind (a launch film keeps the hand throughout)
  const base = (root.dataset.cursorBase as CursorKind | undefined) ?? 'pointer'
  let next: CursorKind = base
  // What is actually on top under the point decides, as a real pointer
  // works: a button in a popover over a text area is not text. Walk up
  // from the topmost element to the nearest marked one.
  // Every layer, with pointer-events forced on for the test: demos turn
  // them off on overlays (a menu, margin buttons), and the cursor must
  // still read what is visibly on top, not the text beneath it. Layers
  // that are see-through (faded out) are skipped.
  root.setAttribute('data-hit', '')
  const stack = document.elementsFromPoint(box.left + p.x * s, box.top + p.y * s)
  root.removeAttribute('data-hit')
  const top = stack.find((el) => {
    if (!root.contains(el) || el.closest('.ss-cursor, .ss-keys, .ss-ripple')) return false
    // A layer that turned pointer-events off counts only where it is a
    // control or a target; a bare overlay (connectors, a flight layer)
    // must not cover what is under it
    if (getComputedStyle(el).pointerEvents === 'none' && !el.closest('[data-cursor], [data-target], button, a[href], [role="button"], [role="menuitem"], [role="option"], [role="tab"]')) return false
    let o = 1
    for (let n: Element | null = el; n && n !== root.parentElement; n = n.parentElement) {
      const cs = getComputedStyle(n)
      if (cs.visibility === 'hidden') return false
      o *= Number(cs.opacity)
    }
    return o > 0.15
  })
  if (top) {
    // A control inside a marked area (a button over text) is the pointer
    // again unless it's marked itself, as on a real screen
    const n = top.closest<HTMLElement>('[data-cursor], button, a[href], [role="button"], [role="menuitem"], [role="option"], [role="tab"]')
    next = n && root.contains(n) && n.dataset.cursor ? (n.dataset.cursor as CursorKind) : base
    return next
  }
  // Off screen (nothing to hit-test): judge by boxes alone
  marked.forEach((n) => {
    const r = n.getBoundingClientRect()
    const x = (r.left - box.left) / s
    const y = (r.top - box.top) / s
    // Later (inner) matches win, so a link inside a text block is a hand
    if (p.x >= x && p.x <= x + r.width / s && p.y >= y && p.y <= y + r.height / s) next = n.dataset.cursor as CursorKind
  })
  return next
}

// The character offset a text selection reaches with the pointer at `at`
// (see Act.caret): measured from the element's own characters.
export function caretOffset(el: HTMLElement, root: HTMLElement, at: Point): number {
  const box = root.getBoundingClientRect()
  const k = box.width / root.offsetWidth || 1
  const x = box.left + at.x * k
  const y = box.top + at.y * k
  // Measure the element's own characters rather than hit-testing, so
  // overlays (a rewrite, a highlight layer, the cursor) never get in the way
  const chars: { left: number; right: number; mid: number; top: number; bottom: number; at: number }[] = []
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  const r = document.createRange()
  let offset = 0
  // Text that can't be seen isn't selectable: a rewrite waiting at opacity 0
  // over the original would otherwise pull the caret onto its own lines
  const hidden = (node: Node) => {
    for (let p = node.parentElement; p; p = p === el ? null : p.parentElement) {
      const cs = getComputedStyle(p)
      if (cs.opacity === '0' || cs.visibility === 'hidden' || cs.display === 'none') return true
    }
    return false
  }
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const text = n.textContent ?? ''
    if (hidden(n)) continue
    for (let c = 0; c < text.length; c++) {
      r.setStart(n, c)
      r.setEnd(n, c + 1)
      const b = r.getBoundingClientRect()
      if (b.width || b.height) chars.push({ left: b.left, right: b.right, mid: (b.left + b.right) / 2, top: b.top, bottom: b.bottom, at: offset + c })
    }
    offset += text.length
  }
  if (!chars.length) return 0
  if (y < chars[0].top) return 0
  if (y > chars[chars.length - 1].bottom) return offset
  // The visual line nearest the pointer, then the boundary nearest it on that line
  let line = chars[0]
  for (const ch of chars) if (Math.abs((ch.top + ch.bottom) / 2 - y) < Math.abs((line.top + line.bottom) / 2 - y)) line = ch
  const row = chars.filter((ch) => Math.abs(ch.top - line.top) < (line.bottom - line.top) / 2)
  const next = row.find((ch) => ch.mid > x)
  return next ? next.at : row[row.length - 1].at + 1
}
