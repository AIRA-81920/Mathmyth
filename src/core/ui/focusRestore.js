// Focus restoration guards for the history drawer.
// These are intentionally independent of React so the fallback and scheduling
// rules can be unit-tested without a DOM.

export function isTouchCompatibilityMouseDown(mouse) {
  return Boolean(mouse) && mouse.button === 0 && mouse.cancelable === true
    && mouse.sourceCapabilities?.firesTouchEvents === true
}

export function isUsableFocusTarget(target) {
  if (!target || typeof target.focus !== 'function') return false
  const doc = target.ownerDocument ?? globalThis.document
  if (!target.isConnected) return false
  if (target === doc?.body || target === doc?.documentElement) return false
  if (target.disabled) return false
  if (target.closest?.('[inert]')) return false
  if (target.hidden) return false
  const style = doc?.defaultView?.getComputedStyle?.(target)
  if (style && (style.display === 'none' || style.visibility === 'hidden')) return false
  return true
}

export function hasVisibleModalOrMenu(doc = globalThis.document) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return false
  return [...doc.querySelectorAll('.message-menu-layer, .dialog-layer, .formula-selection-menu')]
    .some((node) => {
      const style = node.ownerDocument?.defaultView?.getComputedStyle?.(node)
      return Boolean(style) && style.display !== 'none' && style.visibility !== 'hidden'
    })
}

// A pending refocus must not take focus back after the user (or another layer)
// has already moved it somewhere new.
export function canRestoreFocus(target, doc = globalThis.document) {
  if (!isUsableFocusTarget(target)) return false
  if (hasVisibleModalOrMenu(doc)) return false
  // A reopened drawer owns focus again; an already-running close must not steal it.
  if (doc?.querySelector?.('.drawer-layer.is-open')) return false
  const active = doc?.activeElement
  if (active === target) return false
  if (!active || active === doc?.body || active === doc?.documentElement) return true
  return Boolean(doc?.querySelector?.('.history-drawer')?.contains(active))
}

