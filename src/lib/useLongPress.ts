import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react'

type LongPressOptions = {
  disabled?: boolean
  delay?: number
  onLongPress: (x: number, y: number) => void
}

/**
 * 触屏长按手势 Hook（仅响应 touch 指针）：
 * 用于移动端呼出上下文菜单；滑动超过 10px 自动取消，触发后拦截松手补发的 click/mousedown。
 */
export function useLongPress({ disabled = false, delay = 480, onLongPress }: LongPressOptions) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const startRef = useRef<{ x: number; y: number } | null>(null)
  const firedRef = useRef(false)
  const cleanupSuppressionRef = useRef<(() => void) | null>(null)

  function clearTimer() {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  function clearSuppression() {
    if (cleanupSuppressionRef.current) {
      cleanupSuppressionRef.current()
      cleanupSuppressionRef.current = null
    }
    firedRef.current = false
  }

  function armSuppression() {
    clearSuppression()
    firedRef.current = true
    let releaseTimer: ReturnType<typeof setTimeout> | null = null

    const swallowMouseDown = (ev: globalThis.MouseEvent) => {
      if (firedRef.current) {
        ev.stopPropagation()
      }
    }
    const onNextPointerDown = () => {
      clearSuppression()
    }

    window.addEventListener('mousedown', swallowMouseDown, true)
    window.addEventListener('pointerdown', onNextPointerDown, true)

    cleanupSuppressionRef.current = () => {
      window.removeEventListener('mousedown', swallowMouseDown, true)
      window.removeEventListener('pointerdown', onNextPointerDown, true)
      if (releaseTimer) clearTimeout(releaseTimer)
    }

    return (ms: number) => {
      if (releaseTimer) clearTimeout(releaseTimer)
      releaseTimer = setTimeout(() => {
        clearSuppression()
      }, ms)
    }
  }

  const scheduleReleaseRef = useRef<((ms: number) => void) | null>(null)

  useEffect(() => {
    return () => {
      clearTimer()
      clearSuppression()
    }
  }, [])

  function onPointerDown(e: PointerEvent) {
    if (disabled || e.pointerType !== 'touch') return
    clearTimer()
    clearSuppression()
    const x = e.clientX
    const y = e.clientY
    startRef.current = { x, y }
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      scheduleReleaseRef.current = armSuppression()
      onLongPress(x, y)
    }, delay)
  }

  function onPointerMove(e: PointerEvent) {
    if (!timerRef.current || !startRef.current) return
    const dx = e.clientX - startRef.current.x
    const dy = e.clientY - startRef.current.y
    if (dx * dx + dy * dy > 100) {
      clearTimer()
      startRef.current = null
    }
  }

  function cancel() {
    clearTimer()
    startRef.current = null
    if (firedRef.current && scheduleReleaseRef.current) {
      scheduleReleaseRef.current(450)
      scheduleReleaseRef.current = null
    }
  }

  function onClickCapture(e: MouseEvent) {
    if (firedRef.current) {
      e.preventDefault()
      e.stopPropagation()
      clearSuppression()
    }
  }

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    onClickCapture,
  }
}
