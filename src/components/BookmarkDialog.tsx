import { createPortal } from 'react-dom'
import { useEffect, useId, useRef, useState } from 'react'
import { Activity, Camera, Check, ChevronDown, Edit3, Folder, Loader2, Shield, X } from 'lucide-react'
import { faviconFor, fetchWebsiteTitle, hostnameOf, normalizeIconUrl, normalizeUrl } from '../lib/utils'
import { useNavStore } from '../store/useNavStore'
import { IconPickerModal } from './IconPickerModal'
import type { Bookmark, Category, SubCategory } from '../types'

type Props = {
  bookmark?: Bookmark | null
  categories: Category[]
  subCategories?: SubCategory[]
  defaultCategoryId?: string
  defaultSubCategoryId?: string
  onCancel: () => void
  onSubmit: (values: {
    categoryId?: string
    subCategoryId?: string
    title: string
    url: string
    iconUrl?: string
    note?: string
    isPrivate?: boolean
    checkStatus?: boolean
  }) => Promise<void>
}

export function BookmarkDialog({
  bookmark,
  categories,
  subCategories = [],
  defaultCategoryId,
  defaultSubCategoryId,
  onCancel,
  onSubmit,
}: Props) {
  const titleId = useId()
  const cachedIcons = useNavStore((s) => s.cachedIcons)
  const isSubTarget = Boolean(bookmark?.subCategoryId || defaultSubCategoryId)
  const [targetType, setTargetType] = useState<'main' | 'sub'>(isSubTarget ? 'sub' : 'main')
  const [title, setTitle] = useState(bookmark?.title ?? '')
  const [url, setUrl] = useState(bookmark?.url ?? '')
  const [categoryId, setCategoryId] = useState(
    bookmark?.categoryId ?? defaultCategoryId ?? categories[0]?.id ?? '',
  )
  const [subCategoryId, setSubCategoryId] = useState(
    bookmark?.subCategoryId ?? defaultSubCategoryId ?? subCategories[0]?.id ?? '',
  )
  const [iconUrl, setIconUrl] = useState(bookmark?.iconUrl ?? '')
  const [note, setNote] = useState(bookmark?.note ?? '')
  const [showNote, setShowNote] = useState(Boolean(bookmark?.note?.trim()))
  const [showCategorySelect, setShowCategorySelect] = useState(false)
  const [showIconPicker, setShowIconPicker] = useState(false)
  const [showPrivacy, setShowPrivacy] = useState(false)
  const [isPrivate, setIsPrivate] = useState(Boolean(bookmark?.isPrivate))
  const [checkStatus, setCheckStatus] = useState<boolean | undefined>(bookmark?.checkStatus)
  const [fetchingTitle, setFetchingTitle] = useState(false)
  const [fetchStatus, setFetchStatus] = useState<'idle' | 'failed' | 'success'>('idle')
  const [saving, setSaving] = useState(false)
  const host = url.trim() ? hostnameOf(url) : ''
  const displayIconUrl = iconUrl
    ? normalizeIconUrl(iconUrl)
    : host
      ? cachedIcons[host] || faviconFor(url)
      : ''
  const urlInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || showIconPicker) return
      event.stopPropagation()
      if (showPrivacy) {
        setShowPrivacy(false)
        return
      }
      if (showCategorySelect) {
        setShowCategorySelect(false)
        return
      }
      onCancel()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onCancel, showCategorySelect, showIconPicker, showPrivacy])

  const currentCategory =
    targetType === 'main'
      ? categories.find((c) => c.id === categoryId) || categories[0] || { name: '主分类' }
      : subCategories.find((sc) => sc.id === subCategoryId) || subCategories[0] || { name: '二级分类' }

  async function handleFetchTitle() {
    const rawUrl = url.trim()
    if (!rawUrl) return
    setFetchingTitle(true)
    setFetchStatus('idle')
    try {
      const fetched = await fetchWebsiteTitle(rawUrl)
      if (fetched) {
        setTitle(fetched.slice(0, 100))
        setFetchStatus('success')
        setTimeout(() => setFetchStatus('idle'), 2000)
      } else {
        setFetchStatus('failed')
        setTimeout(() => setFetchStatus('idle'), 2500)
      }
    } catch {
      setFetchStatus('failed')
      setTimeout(() => setFetchStatus('idle'), 2500)
    } finally {
      setFetchingTitle(false)
    }
  }

  async function handleSubmit(keepOpen = false) {
    const trimmedTitle = title.trim()
    const trimmedUrl = url.trim()
    if (!trimmedTitle || !trimmedUrl) return
    setSaving(true)
    try {
      await onSubmit({
        title: trimmedTitle,
        url: normalizeUrl(trimmedUrl),
        categoryId: targetType === 'main' ? categoryId : undefined,
        subCategoryId: targetType === 'sub' ? subCategoryId : undefined,
        // 顺手清掉旧版选择器留下的双重编码，让数据在编辑时逐步自愈
        iconUrl: normalizeIconUrl(iconUrl.trim()) || undefined,
        note: note.trim() || undefined,
        isPrivate: isPrivate || undefined,
        checkStatus,
      })
      if (keepOpen) {
        setTitle('')
        setUrl('')
        setIconUrl('')
        setNote('')
        setShowNote(false)
        setIsPrivate(false)
        setCheckStatus(undefined)
        setShowPrivacy(false)
        setShowCategorySelect(false)
        urlInputRef.current?.focus()
      } else {
        onCancel()
      }
    } finally {
      setSaving(false)
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="nav-dialog flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white dark:bg-neutral-900 shadow-2xl animate-in fade-in zoom-in-95 duration-150"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-neutral-100 px-4 py-3.5 dark:border-neutral-800 sm:px-6 sm:py-4">
          <h2 id={titleId} className="text-lg font-semibold text-neutral-800 dark:text-neutral-200">
            {bookmark ? '编辑网址' : '添加网址'}
          </h2>
          <button
            type="button"
            aria-label="关闭对话框"
            onClick={onCancel}
            className="text-neutral-400 dark:text-neutral-500 hover:text-neutral-600 dark:hover:text-neutral-300 transition"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            void handleSubmit(false)
          }}
          className="flex min-h-0 flex-1 flex-col text-xs text-neutral-700 dark:text-neutral-200"
        >
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-6">
          {/* Row 1: Website Address + 抓取标题 Button */}
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <input
                ref={urlInputRef}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="网站地址，如：https://www.baidu.com/"
                required
                className="w-full rounded-xl border border-orange-500 bg-white dark:bg-neutral-900 text-neutral-800 dark:text-neutral-100 px-3.5 py-2.5 text-xs outline-none focus:ring-2 focus:ring-orange-500/20"
              />
            </div>
            <button
              type="button"
              onClick={handleFetchTitle}
              disabled={fetchingTitle || !url.trim()}
              className={`flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-xl border px-3 sm:px-4 py-2.5 font-medium shadow-sm transition disabled:opacity-50 ${
                fetchStatus === 'failed'
                  ? 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400'
                  : fetchStatus === 'success'
                    ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400'
                    : 'border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800'
              }`}
            >
              {fetchingTitle && <Loader2 className="h-3.5 w-3.5 animate-spin text-orange-500" />}
              <span>
                {fetchingTitle
                  ? '抓取中...'
                  : fetchStatus === 'failed'
                    ? '抓取失败'
                    : fetchStatus === 'success'
                      ? '抓取成功'
                      : '抓取标题'}
              </span>
            </button>
          </div>

          {/* Row 2: Camera icon + Website Name + 0/100 */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowIconPicker(true)}
              title="从图标库选择或自定义图标"
              className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl border transition ${
                iconUrl
                  ? 'border-orange-500 bg-orange-50 dark:bg-orange-950/40 text-orange-600 dark:text-orange-400'
                  : 'border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-400 dark:text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:text-neutral-600 dark:hover:text-neutral-300'
              }`}
            >
              {displayIconUrl ? (
                <img
                  key={displayIconUrl}
                  src={displayIconUrl}
                  alt=""
                  className="h-5 w-5 object-contain rounded"
                  onError={(e) => {
                    ;(e.currentTarget as HTMLElement).style.display = 'none'
                  }}
                />
              ) : (
                <Camera className="h-4 w-4" />
              )}
            </button>

            <div className="relative min-w-0 flex-1">
              <input
                value={title}
                maxLength={100}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="网站名称"
                required
                className="w-full rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3.5 py-2.5 pr-14 text-xs outline-none focus:border-orange-500"
              />
              <span className="absolute right-3 top-3 text-[11px] text-neutral-500 dark:text-neutral-400">
                {title.length}/100
              </span>
            </div>
          </div>

          {/* Row 3: Add Note & Status Monitor (Left) + Category Switcher (Right) */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setShowNote((prev) => !prev)}
                className="flex shrink-0 whitespace-nowrap items-center gap-1 text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white"
              >
                <Edit3 className="h-3.5 w-3.5 shrink-0" />
                <span>{showNote ? '收起备注' : '添加备注'}</span>
              </button>

              <button
                type="button"
                data-testid="bookmark-status-mode"
                onClick={() =>
                  setCheckStatus((prev) => (prev === undefined ? true : prev === true ? false : undefined))
                }
                title="切换该书签的连通性状态灯探测方式（自动识别内网/服务器/GPU/VPN、强制开启或强制关闭）"
                className={`flex shrink-0 whitespace-nowrap items-center gap-1 transition cursor-pointer ${
                  checkStatus === true
                    ? 'font-medium text-emerald-600 dark:text-emerald-400'
                    : checkStatus === false
                      ? 'text-neutral-400 dark:text-neutral-500'
                      : 'text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white'
                }`}
              >
                <Activity className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {checkStatus === true
                    ? '状态灯：已开启'
                    : checkStatus === false
                      ? '状态灯：已关闭'
                      : '状态灯：自动'}
                </span>
              </button>
            </div>

            <div className="relative flex min-w-0 flex-1 items-center justify-end gap-1 text-neutral-600 dark:text-neutral-300">
              <Folder className="h-3.5 w-3.5 shrink-0 text-neutral-400 dark:text-neutral-500" />
              <span className="min-w-0 truncate font-medium text-neutral-800 dark:text-neutral-200">
                {targetType === 'main' ? `主分类 · ${currentCategory.name}` : `二级分类 · ${currentCategory.name}`}
              </span>
              <button
                type="button"
                onClick={() => setShowCategorySelect((prev) => !prev)}
                className="shrink-0 whitespace-nowrap text-orange-500 hover:text-orange-600 font-medium ml-1"
              >
                切换
              </button>
            </div>
          </div>

          {/* Category Dropdown (if 切换 clicked) */}
          {showCategorySelect && (
            <div className="rounded-2xl border border-neutral-200/90 dark:border-neutral-700 bg-neutral-50/70 dark:bg-neutral-800/50 p-3 animate-in fade-in zoom-in-95 duration-100">
              <div className="flex items-center justify-between pb-2 mb-2 border-b border-neutral-200/60 dark:border-neutral-700 text-[11px] text-neutral-500 dark:text-neutral-400">
                <span>选择归属分类：</span>
                <button
                  type="button"
                  onClick={() => setShowCategorySelect(false)}
                  className="hover:text-neutral-800 dark:hover:text-neutral-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Main vs Sub category tab switch */}
              {subCategories.length > 0 && (
                <div className="flex rounded-xl bg-neutral-200/60 dark:bg-neutral-800 p-0.5 text-xs mb-2.5">
                  <button
                    type="button"
                    onClick={() => setTargetType('main')}
                    className={`flex-1 rounded-lg py-1 text-center font-medium transition ${
                      targetType === 'main'
                        ? 'bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white shadow-sm'
                        : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
                    }`}
                  >
                    主分类 ({categories.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTargetType('sub')}
                    className={`flex-1 rounded-lg py-1 text-center font-medium transition ${
                      targetType === 'sub'
                        ? 'bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white shadow-sm'
                        : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
                    }`}
                  >
                    二级多级分类 ({subCategories.length})
                  </button>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                {targetType === 'main'
                  ? categories.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setCategoryId(c.id)
                          setShowCategorySelect(false)
                        }}
                        className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition ${
                          c.id === categoryId
                            ? 'bg-orange-500 text-on-accent shadow-sm ring-2 ring-orange-500/20'
                            : 'bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:border-neutral-300'
                        }`}
                      >
                        <span
                          className={`h-2 w-2 rounded-full ${c.id === categoryId ? 'bg-white dark:bg-neutral-900' : ''}`}
                          style={c.id !== categoryId ? { backgroundColor: c.color } : undefined}
                        />
                        <span>{c.name}</span>
                        {c.id === categoryId && <Check className="h-3 w-3 ml-0.5 stroke-[3]" />}
                      </button>
                    ))
                  : subCategories.map((sc) => (
                      <button
                        key={sc.id}
                        type="button"
                        onClick={() => {
                          setSubCategoryId(sc.id)
                          setShowCategorySelect(false)
                        }}
                        className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition ${
                          sc.id === subCategoryId
                            ? 'bg-orange-500 text-on-accent shadow-sm ring-2 ring-orange-500/20'
                            : 'bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:border-neutral-300'
                        }`}
                      >
                        <span>{sc.name}</span>
                        {sc.id === subCategoryId && <Check className="h-3 w-3 ml-0.5 stroke-[3]" />}
                      </button>
                    ))}
              </div>
            </div>
          )}

          {/* Note Input (if opened) */}
          {showNote && (
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              placeholder="添加书签描述或备注..."
              className="w-full rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-3 text-xs outline-none focus:border-orange-500"
            />
          )}
          </div>

          {/* Row 4 (Fixed Footer): Privacy Settings (Left) & Action Buttons (Right) */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-neutral-100 px-4 py-3.5 dark:border-neutral-800 sm:px-6">
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowPrivacy((prev) => !prev)}
                className="flex shrink-0 whitespace-nowrap items-center gap-1 text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white"
              >
                <Shield className="h-3.5 w-3.5 shrink-0 text-neutral-400 dark:text-neutral-500" />
                <span>隐私设置</span>
                <ChevronDown className="h-3 w-3 shrink-0" />
              </button>

              {showPrivacy && (
                <div className="absolute bottom-full left-0 z-20 mb-2 w-44 rounded-xl border border-neutral-100 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-2.5 shadow-xl">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isPrivate}
                      onChange={(e) => setIsPrivate(e.target.checked)}
                      className="rounded text-orange-500"
                    />
                    <span className="text-neutral-700 dark:text-neutral-200">仅自己可见</span>
                  </label>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 sm:gap-2.5">
              {!bookmark && (
                <button
                  type="button"
                  disabled={saving || !title.trim() || !url.trim()}
                  onClick={() => void handleSubmit(true)}
                  className="shrink-0 whitespace-nowrap rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 sm:px-4 py-2 font-medium text-neutral-700 dark:text-neutral-200 shadow-sm transition hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-50"
                >
                  保存并继续添加
                </button>
              )}
              <button
                type="submit"
                disabled={saving || !title.trim() || !url.trim()}
                className="shrink-0 whitespace-nowrap rounded-xl bg-orange-500 px-4 sm:px-6 py-2 font-medium text-on-accent shadow-sm transition hover:bg-orange-600 disabled:opacity-50"
              >
                {saving ? '保存中...' : '保存'}
              </button>
            </div>
          </div>
        </form>
      </div>

      {/* Icon Library Picker Modal */}
      {showIconPicker && (
        <IconPickerModal
          currentIconUrl={normalizeIconUrl(iconUrl)}
          onSelectIcon={(url) => setIconUrl(url)}
          onClose={() => setShowIconPicker(false)}
        />
      )}
    </div>
  , document.body)
}
