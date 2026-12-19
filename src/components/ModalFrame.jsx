import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { lastPressAt } from '../core/ui/pressState.js'

const focusable = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export default function ModalFrame({ open, titleId, descriptionId, onClose, initialFocusRef, className = '', layerClassName = '', children }) {
  const dialogRef = useRef(null)
  // 打开时刻：配合 pressState 判断某次遮罩点击是不是"打开面板那一次按下的尾巴"。
  const openedAtRef = useRef(0)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    if (!open) return
    openedAtRef.current = performance.now()
    const previousFocus = document.activeElement
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const focusInside = () => {
      const target = initialFocusRef?.current
      if (target && !target.disabled) { target.focus(); return }
      const first = dialogRef.current?.querySelector(focusable)
      if (first) { first.focus(); return }
      dialogRef.current?.focus()
    }
    focusInside()
    function handleFocusIn(event) {
      if (event.target === document.body || event.target === document.documentElement) return
      if (dialogRef.current?.contains(event.target)) return
      // 嵌套对话框 / 从对话框里弹出的菜单有各自的焦点归属，不能抢回。
      if (event.target.closest?.('.dialog-layer, .message-menu-layer, .formula-selection-menu')) return
      focusInside()
    }
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        closeRef.current?.()
        return
      }
      if (event.key !== 'Tab') return
      const controls = dialogRef.current?.querySelectorAll(focusable)
      if (!controls?.length) return
      const first = controls[0]
      const last = controls[controls.length - 1]
      if (event.shiftKey && (document.activeElement === first || !dialogRef.current.contains(document.activeElement))) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (document.activeElement === last || !dialogRef.current.contains(document.activeElement))) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', handleKeyDown, true)
    document.addEventListener('focusin', handleFocusIn)
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true)
      document.removeEventListener('focusin', handleFocusIn)
      document.body.style.overflow = previousOverflow
      if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [open, initialFocusRef])

  if (!open) return null
  return createPortal(
    <div className={`dialog-layer${layerClassName ? ` ${layerClassName}` : ''}`}>
      <div className="dialog-backdrop" aria-hidden="true" onClick={() => {
        // 这一次点击的按下时间早于面板打开 → 它是长按手势的尾巴，不是关闭意图。
        if (lastPressAt() < openedAtRef.current) return
        onClose()
      }} />
      <section ref={dialogRef} className={`modal-frame ${className}`} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={descriptionId} tabIndex={-1}>
        {children}
      </section>
    </div>,
    document.body,
  )
}
