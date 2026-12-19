import { useLayoutEffect } from 'react'

// 非当前区域只对可聚焦控件挂 inert。区域内容可能是上万节点的长会话，
// 整页 inert 会同步重算整棵子树的可聚焦性；而区域本身已经 aria-hidden，
// 切断键盘/程序化焦点只需要覆盖这些控件。
const FOCUSABLE = 'a[href], area[href], button, input, select, textarea, iframe, object, embed, summary, [tabindex], [contenteditable]:not([contenteditable="false"]), audio[controls], video[controls]'
const MANAGED = 'data-focusable-inert'

function markOne(node) {
  if (!(node instanceof Element) || !node.matches(FOCUSABLE)) return false
  if (node.closest(`[${MANAGED}]`) || node.closest('[inert]')) return false
  if ('disabled' in node && node.disabled) return false
  if (node.hasAttribute('hidden')) return false
  node.inert = true
  node.setAttribute(MANAGED, '')
  return true
}

function markTree(node) {
  if (!(node instanceof Element)) return
  if (markOne(node)) return
  for (const child of node.querySelectorAll(FOCUSABLE)) markOne(child)
}

export default function useFocusableInert(ref, inactive) {
  useLayoutEffect(() => {
    const root = ref.current
    if (!root || !inactive) return undefined
    for (const node of root.querySelectorAll(FOCUSABLE)) markOne(node)
    let cancelled = false
    const observer = new MutationObserver((records) => {
      if (cancelled) return
      for (const record of records) {
        for (const node of record.addedNodes) markTree(node)
      }
    })
    observer.observe(root, { childList: true, subtree: true })
    return () => {
      cancelled = true
      observer.disconnect()
      for (const node of root.querySelectorAll(`[${MANAGED}]`)) {
        node.inert = false
        node.removeAttribute(MANAGED)
      }
    }
  }, [ref, inactive])
}
