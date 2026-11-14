import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ComponentType } from 'react'
import { createPortal } from 'react-dom'
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CornerDownLeft,
  FileEdit,
  ListTodo,
  Maximize2,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Play,
  RotateCcw,
  Settings as SettingsIcon,
  Sparkles,
  Target,
  Trash2,
} from 'lucide-react'
import type { MemoItem, Settings } from '../types'
import { usePomodoro, type PomodoroController } from '../lib/usePomodoro'
import { MemoRow } from './MemoRow'
import { WorkbenchSyncIcon, WorkbenchSyncStatus } from './WorkbenchSyncStatus'

type FullscreenComponent = ComponentType<{
  timer: PomodoroController
  open: boolean
  onClose: () => void
  accentColor: string
  taskText?: string
}>
type CompletionComponent = ComponentType<{ timer: PomodoroController; onOpen: () => void }>
type SettingsDialogComponent = ComponentType<{ timer: PomodoroController; open: boolean; onClose: () => void }>

let resolvedFullscreen: FullscreenComponent | null = null
let resolvedCompletion: CompletionComponent | null = null
let resolvedSettingsDialog: SettingsDialogComponent | null = null

const loadPomodoroFullscreen = () =>
  import('./PomodoroFullscreen').then((m) => {
    resolvedFullscreen = m.PomodoroFullscreen
    return { default: m.PomodoroFullscreen }
  })
const loadPomodoroCompletion = () =>
  import('./PomodoroReminders').then((m) => {
    resolvedCompletion = m.PomodoroCompletion
    resolvedSettingsDialog = m.PomodoroSettingsDialog
    return { default: m.PomodoroCompletion }
  })
const loadPomodoroSettingsDialog = () =>
  import('./PomodoroReminders').then((m) => {
    resolvedCompletion = m.PomodoroCompletion
    resolvedSettingsDialog = m.PomodoroSettingsDialog
    return { default: m.PomodoroSettingsDialog }
  })

const LazyPomodoroFullscreen = lazy(loadPomodoroFullscreen)
const LazyPomodoroCompletion = lazy(loadPomodoroCompletion)
const LazyPomodoroSettingsDialog = lazy(loadPomodoroSettingsDialog)

function renderLazySlot<T extends object>(
  Resolved: ComponentType<T> | null,
  LazyComp: ComponentType<T>,
  props: ComponentProps<ComponentType<T>>,
) {
  if (Resolved) return <Resolved {...props} />
  return (
    <Suspense fallback={null}>
      <LazyComp {...props} />
    </Suspense>
  )
}

const ACCENT_COLOR = 'var(--color-orange-500)'
const ACCENT_SOFT_BG = 'color-mix(in srgb, var(--color-orange-500) 7%, transparent)'
const ACCENT_SOFT_BORDER = 'color-mix(in srgb, var(--color-orange-500) 19%, transparent)'

async function requestPageFullscreen(): Promise<boolean> {
  const root = document.documentElement
  if (!document.fullscreenEnabled || typeof root.requestFullscreen !== 'function') return false
  if (document.fullscreenElement) return true
  try {
    await root.requestFullscreen({ navigationUI: 'hide' })
    return true
  } catch {
    return false
  }
}

type Props = {
  scratchpadContent: string
  memos: MemoItem[]
  settings: Settings
  collapsed?: boolean
  activeTab?: ActiveTab
  onSelectTab?: (tab: ActiveTab) => void
  onToggleCollapse: () => void
  onSaveScratchpad: (content: string) => Promise<void>
  onAddMemo: (text: string) => Promise<void> | void
  onUpdateMemo: (id: string, text: string) => Promise<void> | void
  onToggleMemo: (id: string) => Promise<void> | void
  onDeleteMemo: (id: string) => Promise<void> | void
}

type ActiveTab = 'scratchpad' | 'todo' | 'focus'
type TodoFilter = 'all' | 'pending' | 'done'

function formatPomoTime(sec: number) {
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/**
 * 隔离番茄钟高频每秒重渲染：常驻挂载以保留后台计时、音频与系统通知，
 * 仅在侧栏展开且位于「专注」标签时通过 portal 渲染面板 UI。
 */
function PomodoroHost({
  mountEl,
  focusedMemoText,
  pendingMemosCount,
  onClearFocusedMemo,
  onOpenFocusTimer,
  onGoTodo,
}: {
  mountEl: HTMLElement | null
  focusedMemoText?: string
  pendingMemosCount: number
  onClearFocusedMemo: () => void
  onOpenFocusTimer: () => void
  onGoTodo: () => void
}) {
  const pomodoro = usePomodoro(onOpenFocusTimer)
  const {
    mode: pomoMode,
    isRunning,
    timeLeft,
    todayCount: todayPomoCount,
    todayMinutes: todayPomoMinutes,
    switchMode: switchPomoMode,
    toggle: toggleTimer,
    reset: resetTimer,
  } = pomodoro
  const pomoDurations = pomodoro.preferences.durations
  const [showPomoSettings, setShowPomoSettings] = useState(false)
  const [showPomoFullscreen, setShowPomoFullscreen] = useState(false)

  const openPomoFullscreen = () => {
    void requestPageFullscreen()
    setShowPomoFullscreen(true)
  }
  const closePomoFullscreen = useCallback(() => setShowPomoFullscreen(false), [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadPomodoroSettingsDialog().then(() => {
        void loadPomodoroFullscreen()
      })
    }, 0)
    return () => window.clearTimeout(timer)
  }, [])

  const pomoTotal = pomoDurations[pomoMode] * 60
  const pomoProgress = Math.max(0, Math.min(100, ((pomoTotal - timeLeft) / pomoTotal) * 100))

  const focusPanel = mountEl
    ? createPortal(
        <div className="space-y-3.5">
          {/* Linked Task Card */}
          {focusedMemoText ? (
            <div
              style={{ borderColor: ACCENT_SOFT_BORDER, backgroundColor: ACCENT_SOFT_BG }}
              className="flex items-center justify-between rounded-xl border px-3 py-2 text-xs"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <Target style={{ color: ACCENT_COLOR }} className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate text-neutral-700 dark:text-neutral-300 font-medium">
                  当前专注：{focusedMemoText}
                </span>
              </div>
              <button
                type="button"
                onClick={onClearFocusedMemo}
                className="text-[10px] text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200 shrink-0 ml-1"
              >
                取消关联
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between rounded-xl border border-black/5 dark:border-white/5 bg-black/[0.02] dark:bg-white/[0.02] px-3 py-1.5 text-xs text-neutral-500">
              <div className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                <span>无关联任务（全局专注模式）</span>
              </div>
              {pendingMemosCount > 0 && (
                <button
                  type="button"
                  onClick={onGoTodo}
                  style={{ color: ACCENT_COLOR }}
                  className="text-[11px] hover:underline"
                >
                  选择待办
                </button>
              )}
            </div>
          )}

          {/* Pomodoro Timer */}
          <div className="rounded-2xl border border-black/5 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.02] p-3 text-center">
            {/* Mode Switcher */}
            <div className="inline-flex max-w-full flex-wrap items-center justify-center gap-1 rounded-2xl sm:rounded-full bg-black/5 dark:bg-white/5 p-1 text-[11px] mb-2">
              <button
                type="button"
                onClick={() => switchPomoMode('work')}
                style={{
                  backgroundColor: pomoMode === 'work' ? ACCENT_COLOR : undefined,
                }}
                className={`rounded-full px-2.5 py-0.5 font-medium transition ${
                  pomoMode === 'work'
                    ? 'text-on-accent shadow-sm'
                    : 'text-neutral-600 dark:text-neutral-400'
                }`}
              >
                工作 {pomoDurations.work}m
              </button>
              <button
                type="button"
                onClick={() => switchPomoMode('shortBreak')}
                className={`rounded-full px-2.5 py-0.5 font-medium transition ${
                  pomoMode === 'shortBreak'
                    ? 'bg-emerald-500 text-white shadow-sm'
                    : 'text-neutral-600 dark:text-neutral-400'
                }`}
              >
                短休 {pomoDurations.shortBreak}m
              </button>
              <button
                type="button"
                onClick={() => switchPomoMode('longBreak')}
                className={`rounded-full px-2.5 py-0.5 font-medium transition ${
                  pomoMode === 'longBreak'
                    ? 'bg-blue-500 text-white shadow-sm'
                    : 'text-neutral-600 dark:text-neutral-400'
                }`}
              >
                长休 {pomoDurations.longBreak}m
              </button>
            </div>

            {/* Circular Clock Display */}
            <div className="relative mx-auto my-1.5 flex h-24 w-24 items-center justify-center">
              <svg className="h-full w-full -rotate-90 transform" viewBox="0 0 100 100">
                <circle
                  cx="50"
                  cy="50"
                  r="42"
                  className="stroke-black/10 dark:stroke-white/10"
                  strokeWidth="5"
                  fill="none"
                />
                <circle
                  cx="50"
                  cy="50"
                  r="42"
                  style={{ stroke: ACCENT_COLOR }}
                  className="transition-all duration-300"
                  strokeWidth="5"
                  strokeDasharray="263.89"
                  strokeDashoffset={263.89 - (263.89 * pomoProgress) / 100}
                  strokeLinecap="round"
                  fill="none"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="font-mono text-xl font-bold tracking-tight text-neutral-800 dark:text-neutral-100">
                  {formatPomoTime(timeLeft)}
                </span>
                <span className="text-[10px] text-neutral-400">
                  {isRunning ? '专注中...' : pomodoro.status === 'completed' ? '阶段已完成' : pomodoro.status === 'paused' ? '已暂停' : '已就绪'}
                </span>
              </div>
            </div>

            {/* Control Buttons */}
            <div className="mt-2 flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={toggleTimer}
                style={{
                  backgroundColor: isRunning ? undefined : ACCENT_COLOR,
                }}
                className={`flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-semibold shadow-sm transition ${
                  isRunning
                    ? 'bg-neutral-700 text-white hover:bg-neutral-800'
                    : 'text-on-accent hover:opacity-90'
                }`}
              >
                {isRunning ? (
                  <>
                    <Pause className="h-3.5 w-3.5" />
                    <span>暂停</span>
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" />
                    <span>开始</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={resetTimer}
                title="重置计时"
                className="flex h-8 w-8 items-center justify-center rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white/80 dark:bg-neutral-800/80 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-700 transition"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Fullscreen & Settings Triggers */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={openPomoFullscreen}
              aria-label="全屏专注"
              title="全屏显示番茄钟（Esc 退出）"
              data-testid="pomodoro-fullscreen-button"
              className="flex items-center justify-center gap-1.5 rounded-xl border border-black/5 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.02] px-3 py-2 text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.04] transition"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span>全屏专注</span>
            </button>
            <button
              type="button"
              onClick={() => setShowPomoSettings(true)}
              aria-label="打开专注设置"
              data-testid="pomodoro-settings-button"
              className="flex items-center justify-center gap-1.5 rounded-xl border border-black/5 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.02] px-3 py-2 text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.04] transition"
            >
              <SettingsIcon className="h-3.5 w-3.5" />
              <span>专注设置</span>
            </button>
          </div>

          {/* Today Stats */}
          <div className="flex items-center justify-between rounded-xl border border-black/5 dark:border-white/5 bg-black/[0.02] dark:bg-white/[0.02] px-3 py-2 text-xs">
            <span className="text-neutral-500">今日已完成番茄：</span>
            <span data-testid="pomodoro-count" style={{ color: ACCENT_COLOR }} className="font-semibold font-mono">
              {todayPomoCount} 个 ({todayPomoMinutes} 分钟)
            </span>
          </div>
        </div>,
        mountEl,
      )
    : null

  return (
    <>
      {focusPanel}
      {pomodoro.completed &&
        renderLazySlot(resolvedCompletion, LazyPomodoroCompletion, {
          timer: pomodoro,
          onOpen: onOpenFocusTimer,
        })}
      {showPomoSettings &&
        renderLazySlot(resolvedSettingsDialog, LazyPomodoroSettingsDialog, {
          timer: pomodoro,
          open: showPomoSettings,
          onClose: () => setShowPomoSettings(false),
        })}
      {showPomoFullscreen &&
        renderLazySlot(resolvedFullscreen, LazyPomodoroFullscreen, {
          timer: pomodoro,
          open: showPomoFullscreen,
          onClose: closePomoFullscreen,
          accentColor: ACCENT_COLOR,
          taskText: focusedMemoText,
        })}
    </>
  )
}
 
 export function RightSidebar({
   scratchpadContent,
  memos,
   settings,
   collapsed = false,
  activeTab: controlledTab,
  onSelectTab,
   onToggleCollapse,
   onSaveScratchpad,
  onAddMemo,
  onUpdateMemo,
  onToggleMemo,
  onDeleteMemo,
 }: Props) {
  const [internalTab, setInternalTab] = useState<ActiveTab>('scratchpad')
  const activeTab = controlledTab ?? internalTab

  function handleTabChange(tab: ActiveTab) {
    setInternalTab(tab)
    onSelectTab?.(tab)
  }
 
   // ----------------- 1. Scratchpad (即时草稿板) -----------------
   const [text, setText] = useState(scratchpadContent)
  const [prevContent, setPrevContent] = useState(scratchpadContent)
   const [copied, setCopied] = useState(false)
   const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
   const textareaRef = useRef<HTMLTextAreaElement | null>(null)

   const adjustTextareaHeight = useCallback(() => {
     const el = textareaRef.current
     if (!el) return
     const scrollParent = el.closest('.overflow-y-auto') as HTMLElement | null
     const prevScrollTop = scrollParent ? scrollParent.scrollTop : 0
     const isAtBottom = scrollParent
       ? Math.abs(scrollParent.scrollHeight - scrollParent.clientHeight - scrollParent.scrollTop) < 30
       : false

     el.style.height = 'auto'
     const newHeight = Math.max(140, el.scrollHeight + 4)
     el.style.height = `${newHeight}px`

     if (scrollParent) {
       if (isAtBottom) {
         scrollParent.scrollTop = scrollParent.scrollHeight
       } else {
         scrollParent.scrollTop = prevScrollTop
       }
     }
   }, [])

   useLayoutEffect(() => {
     if (activeTab === 'scratchpad') {
       adjustTextareaHeight()
     }
   }, [text, activeTab, adjustTextareaHeight])
 
  if (scratchpadContent !== prevContent) {
    setPrevContent(scratchpadContent)
     setText(scratchpadContent)
  }
 
   function handleTextChange(val: string) {
     setText(val)
     adjustTextareaHeight()
     if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
     saveTimerRef.current = setTimeout(() => {
       void onSaveScratchpad(val)
     }, 400)
   }
 
   function handleCopy() {
     if (!text) return
     void navigator.clipboard.writeText(text)
     setCopied(true)
     setTimeout(() => setCopied(false), 1800)
   }
 
   function handleClear() {
     if (!text) return
     if (window.confirm('确认清空草稿板内容吗？此操作将立即生效。')) {
       if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
       setText('')
       void onSaveScratchpad('')
     }
   }
 
   const charCount = text.length
   const lineCount = text ? text.split('\n').length : 0

   useEffect(() => {
     if (activeTab !== 'scratchpad') return
     const handleResize = () => adjustTextareaHeight()
     window.addEventListener('resize', handleResize)
     return () => window.removeEventListener('resize', handleResize)
   }, [activeTab, adjustTextareaHeight])
 
  // ----------------- 2. Todo / Memo (便签待办) -----------------
  const [todoInput, setTodoInput] = useState('')
  const [todoFilter, setTodoFilter] = useState<TodoFilter>('all')
  const [nowTime, setNowTime] = useState(() => Date.now())
  const [focusedMemoId, setFocusedMemoId] = useState<string | null>(null)

  useEffect(() => {
    if (collapsed || activeTab !== 'todo') return
    setNowTime(Date.now())
    const timer = setInterval(() => setNowTime(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [collapsed, activeTab])

  function handleAddTodo() {
    const val = todoInput.trim()
    if (!val) return
    void onAddMemo(val)
    setTodoInput('')
  }

  function formatMemoTime(timestamp: number, currentNow: number) {
    const diff = Math.floor((currentNow - timestamp) / 1000)
    if (diff < 60) return '刚刚'
    if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`
    if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`
    return `${Math.floor(diff / 86400)} 天前`
  }

  const totalMemos = memos.length
  const doneMemos = memos.filter((m) => m.done).length
  const pendingMemos = totalMemos - doneMemos
  const completionRate = totalMemos > 0 ? Math.round((doneMemos / totalMemos) * 100) : 0

  const filteredMemos = memos.filter((m) => {
    if (todoFilter === 'pending') return !m.done
    if (todoFilter === 'done') return m.done
    return true
  })
 
  // ----------------- 3. Focus & Pomodoro (专注与番茄钟) -----------------
  const openFocusTimer = useCallback(() => {
    setInternalTab('focus')
    onSelectTab?.('focus')
    if (collapsed) onToggleCollapse()
  }, [collapsed, onSelectTab, onToggleCollapse])

  const [showSyncDetails, setShowSyncDetails] = useState(false)
  const [focusMountEl, setFocusMountEl] = useState<HTMLDivElement | null>(null)

  const focusedMemo = memos.find((m) => m.id === focusedMemoId)

  // ----------------- 容器样式 -----------------
  const cardRadius =
    settings.cornerRadius === 'none'
      ? 'rounded-none'
      : settings.cornerRadius === 'md'
        ? 'rounded-xl'
        : 'rounded-2xl'

  return (
    <>
      {collapsed ? (
        <aside id="right-workbench-collapsed" className="shrink-0 z-30 xl:sticky xl:top-14">
          <button
            type="button"
            onClick={onToggleCollapse}
            title="展开常驻工作台 (Alt + \)"
            className={`flex h-10 w-full items-center justify-center gap-1.5 xl:h-24 xl:w-8 xl:flex-col ${cardRadius} nav-glass transition hover:scale-105 hover:border-blue-400`}
          >
            <PanelRightOpen className="h-4 w-4 text-neutral-600 dark:text-neutral-300" />
            <span className="text-[10px] font-semibold text-neutral-700 dark:text-neutral-300 xl:[writing-mode:vertical-lr] tracking-wider">
              工作台
            </span>
          </button>
        </aside>
      ) : (
        <aside
          id="right-workbench"
          className={`flex shrink-0 flex-col w-full max-h-[70vh] xl:sticky xl:top-14 xl:w-[290px] 2xl:w-[310px] xl:max-h-[calc(100vh-4.6rem)] h-auto ${cardRadius} nav-glass overflow-hidden z-30 transition-all duration-200`}
        >
          {/* Top Header */}
          <div className="flex h-11 shrink-0 items-center justify-between border-b border-black/5 dark:border-white/10 px-3.5">
            {/* Segmented Tabs */}
            <div className="flex items-center gap-1 rounded-xl bg-black/5 dark:bg-white/5 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => handleTabChange('scratchpad')}
                className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1 font-medium transition ${
                  activeTab === 'scratchpad'
                    ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-sm'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                }`}
              >
                <FileEdit className="h-3.5 w-3.5 text-blue-500" />
                <span>草稿</span>
              </button>

              <button
                type="button"
                onClick={() => handleTabChange('todo')}
                className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1 font-medium transition ${
                  activeTab === 'todo'
                    ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-sm'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                }`}
              >
                <ListTodo className="h-3.5 w-3.5 text-amber-500" />
                <span>便签</span>
              </button>

              <button
                type="button"
                onClick={() => handleTabChange('focus')}
                className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1 font-medium transition ${
                  activeTab === 'focus'
                    ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-sm'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                }`}
              >
                <Clock className="h-3.5 w-3.5 text-orange-500" />
                <span>专注</span>
              </button>
            </div>
 
         <div className="flex items-center gap-0.5">
         <WorkbenchSyncIcon expanded={showSyncDetails} onToggle={() => setShowSyncDetails(v => !v)} />
         {/* Collapse Button */}
         <button
           type="button"
           onClick={onToggleCollapse}
           title="折叠常驻侧栏"
           className="flex h-7 w-7 items-center justify-center rounded-lg text-neutral-400 hover:bg-black/5 dark:hover:bg-white/5 hover:text-neutral-800 dark:hover:text-neutral-200 transition"
         >
           <PanelRightClose className="h-4 w-4" />
         </button>
         </div>
       </div>
       {showSyncDetails && <div id="workbench-sync-details" className="px-3 pt-2 shrink-0"><WorkbenchSyncStatus /></div>}
 
       {/* Main Scrollable Body */}
       <div className="flex-1 overflow-y-auto p-3.5">
         {/* ================= Tab 1: Scratchpad ================= */}
         {activeTab === 'scratchpad' && (
          <div className="flex flex-col cursor-text" onClick={() => textareaRef.current?.focus()}>
             <textarea
              ref={textareaRef}
              rows={6}
               value={text}
               onChange={(e) => handleTextChange(e.target.value)}
               placeholder="随手粘贴临时代码、调试命令、JSON、网址或思路... 本地即写即存。"
              className="scratchpad-textarea w-full min-h-[140px] resize-none !overflow-hidden bg-transparent text-[13px] leading-relaxed text-neutral-800 dark:text-neutral-100 placeholder-neutral-500 dark:placeholder-neutral-400 outline-none font-mono"
               spellCheck={false}
              style={{
                fieldSizing: 'content',
                overflow: 'hidden',
                scrollbarWidth: 'none',
              } as React.CSSProperties}
             />
           </div>
         )}
 
         {/* ================= Tab 2: Todo / Memo ================= */}
         {activeTab === 'todo' && (
          <div className="flex flex-col space-y-3">
             {/* Progress & Filters */}
             <div className="space-y-2 rounded-2xl border border-black/5 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.02] p-3">
               <div className="flex items-center justify-between text-xs">
                 <span className="font-medium text-neutral-700 dark:text-neutral-300">
                   {doneMemos}/{totalMemos} 项已完成
                 </span>
                <span style={{ color: ACCENT_COLOR }} className="font-semibold text-[11px] font-mono">
                   {completionRate}%
                 </span>
               </div>
 
               {/* Subtle Progress Bar */}
               <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/5 dark:bg-white/10">
                 <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{ width: `${completionRate}%`, backgroundColor: ACCENT_COLOR }}
                 />
               </div>
 
               {/* Filter Pills */}
               <div className="flex items-center gap-1 pt-1 text-[11px]">
                 <button
                   type="button"
                   onClick={() => setTodoFilter('all')}
                   className={`rounded-lg px-2 py-0.5 font-medium transition ${
                     todoFilter === 'all'
                       ? 'bg-neutral-800 text-white dark:bg-white dark:text-neutral-900 shadow-sm'
                       : 'text-neutral-500 dark:text-neutral-400 hover:bg-black/5 dark:hover:bg-white/5'
                   }`}
                 >
                   全部 ({totalMemos})
                 </button>
                 <button
                   type="button"
                   onClick={() => setTodoFilter('pending')}
                  style={{
                    backgroundColor: todoFilter === 'pending' ? ACCENT_COLOR : undefined,
                  }}
                   className={`rounded-lg px-2 py-0.5 font-medium transition ${
                     todoFilter === 'pending'
                      ? 'text-on-accent shadow-sm'
                       : 'text-neutral-500 dark:text-neutral-400 hover:bg-black/5 dark:hover:bg-white/5'
                   }`}
                 >
                   待办 ({pendingMemos})
                 </button>
                 <button
                   type="button"
                   onClick={() => setTodoFilter('done')}
                   className={`rounded-lg px-2 py-0.5 font-medium transition ${
                     todoFilter === 'done'
                       ? 'bg-emerald-600 text-white shadow-sm'
                       : 'text-neutral-500 dark:text-neutral-400 hover:bg-black/5 dark:hover:bg-white/5'
                   }`}
                 >
                   已完成 ({doneMemos})
                 </button>
               </div>
             </div>
 
             {/* Input Box */}
             <div className="relative flex items-center">
               <input
                 value={todoInput}
                 onChange={(e) => setTodoInput(e.target.value)}
                 onKeyDown={(e) => {
                   if (e.key === 'Enter') handleAddTodo()
                 }}
                 placeholder="添加待办便签，按 Enter 保存..."
                 className="w-full rounded-xl border border-black/10 dark:border-white/10 bg-black/[0.03] dark:bg-white/[0.05] py-2 pl-3 pr-8 text-xs text-neutral-800 dark:text-neutral-100 placeholder-neutral-400 outline-none focus:border-orange-500 transition"
               />
               <button
                 type="button"
                 onClick={handleAddTodo}
                 disabled={!todoInput.trim()}
                style={{ backgroundColor: ACCENT_COLOR }}
                className="absolute right-1.5 flex h-6 w-6 items-center justify-center rounded-lg text-on-accent transition hover:opacity-90 disabled:opacity-30"
                 title="保存待办 (Enter)"
               >
                 <CornerDownLeft className="h-3 w-3" />
               </button>
             </div>
 
             {/* Todo Items List */}
            <div className="space-y-1.5 pr-0.5 xl:max-h-[380px] xl:overflow-y-auto">
               {filteredMemos.length === 0 ? (
                 <div className="flex flex-col items-center justify-center py-12 text-center text-neutral-600 dark:text-neutral-300">
                   <CheckCircle2 className="h-8 w-8 text-neutral-300 dark:text-neutral-600 mb-2" />
                   <span className="text-xs">暂无待办事项，今天也是轻松高效的一天 ✨</span>
                 </div>
               ) : (
                 filteredMemos.map((memo) => (
                   <MemoRow
                     key={memo.id}
                     memo={memo}
                     timeLabel={formatMemoTime(memo.createdAt, nowTime)}
                     onToggle={onToggleMemo}
                     onUpdate={onUpdateMemo}
                     onDelete={onDeleteMemo}
                     onFocus={id => { setFocusedMemoId(id); handleTabChange('focus') }}
                   />
                 ))
               )}
             </div>
           </div>
         )}

         {/* ================= Tab 3: Focus & Pomodoro ================= */}
         {activeTab === 'focus' && <div ref={setFocusMountEl} />}
       </div>
 
       {/* Fixed Footer for Scratchpad actions */}
       {activeTab === 'scratchpad' && (
         <div className="flex h-10 shrink-0 items-center justify-between border-t border-black/5 dark:border-white/10 px-3.5 text-xs text-neutral-500 dark:text-neutral-400">
           <span className="text-[11px]">
             {charCount} 字符 • {lineCount} 行
           </span>
           <div className="flex items-center gap-1">
             <button
               type="button"
               onClick={handleCopy}
               disabled={!text}
               className="flex items-center gap-1 rounded-lg px-2 py-1 transition hover:bg-black/5 dark:hover:bg-white/5 hover:text-neutral-800 dark:hover:text-neutral-200 disabled:opacity-40"
             >
               {copied ? (
                 <>
                   <Check className="h-3 w-3 text-emerald-500" />
                   <span className="text-emerald-500 font-medium">已复制</span>
                 </>
               ) : (
                 <>
                   <Copy className="h-3 w-3" />
                   <span>复制</span>
                 </>
               )}
             </button>
             <button
               type="button"
               onClick={handleClear}
               disabled={!text}
               className="flex items-center gap-1 rounded-lg px-2 py-1 text-rose-500 hover:bg-rose-500/10 transition disabled:opacity-40"
               title="清空草稿"
             >
               <Trash2 className="h-3 w-3" />
               <span>清空</span>
             </button>
           </div>
         </div>
       )}
 
       {/* Fixed Footer for Todo actions */}
       {activeTab === 'todo' && (
         <div className="flex h-10 shrink-0 items-center justify-between border-t border-black/5 dark:border-white/10 px-3.5 text-xs text-neutral-500 dark:text-neutral-400">
           <span className="text-[11px]">
             剩余 {pendingMemos} 项待办
           </span>
           {doneMemos > 0 && (
             <button
               type="button"
               onClick={async () => {
                 const doneItems = memos.filter((m) => m.done)
                 await Promise.all(doneItems.map((item) => onDeleteMemo(item.id)))
               }}
               className="text-[11px] text-neutral-400 hover:text-rose-500 transition"
             >
               清理已完成 ({doneMemos})
             </button>
           )}
         </div>
       )}
     </aside>
     )}
     <PomodoroHost
       mountEl={collapsed ? null : focusMountEl}
       focusedMemoText={focusedMemo?.text}
       pendingMemosCount={pendingMemos}
       onClearFocusedMemo={() => setFocusedMemoId(null)}
       onOpenFocusTimer={openFocusTimer}
       onGoTodo={() => handleTabChange('todo')}
     />
    </>
   )
 }
