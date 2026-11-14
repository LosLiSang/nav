import { forwardRef, useEffect, useMemo, useState } from 'react'
import { ChevronDown, ExternalLink } from 'lucide-react'
import { getCalendarDayInfo } from '../lib/calendar'
import { getBrandIcon } from '../lib/brandIcons'
import { useBookmarkIcon } from '../lib/useBookmarkIcon'
import { hostnameOf, resolveTextColor } from '../lib/utils'
import { SearchBar, type SearchBarHandle } from './SearchBar'
import type { Bookmark, SearchEngine, Settings } from '../types'

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const

type Props = {
  engines: SearchEngine[]
  settings: Settings
  bookmarks: Bookmark[]
  cachedIcons?: Record<string, string>
  failedDomains?: Record<string, boolean>
  query: string
  onChangeQuery: (value: string) => void
  onSelectEngine: (engineId: string) => void
  onChangeSettings: (values: Partial<Settings>) => void
  onExitZenMode: () => void
}

function ZenQuickBookmarkItem({
  bookmark,
  settings,
  cachedIcon,
  isFailedDomain,
}: {
  bookmark: Bookmark
  settings: Settings
  cachedIcon?: string
  isFailedDomain?: boolean
}) {
  const iconShape = settings.iconShape ?? 'rounded'
  const brandIcon = getBrandIcon(bookmark.title, bookmark.url, iconShape, settings)
  const { effectiveIconUrl, hasIcon, onIconError } = useBookmarkIcon(bookmark, cachedIcon, isFailedDomain)
  const effectiveTextColor = resolveTextColor(settings)
  const shapeClass =
    iconShape === 'square'
      ? 'rounded-none'
      : iconShape === 'circle'
        ? 'rounded-full'
        : 'rounded-lg'

  return (
    <a
      href={bookmark.url}
      target="_blank"
      rel="noopener noreferrer"
      title={bookmark.note || bookmark.url}
      className="group flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs transition hover:bg-neutral-100/80 dark:hover:bg-neutral-800/80"
    >
      {settings.showBookmarkIcon !== false &&
        (hasIcon ? (
          <img
            src={effectiveIconUrl}
            alt=""
            draggable={false}
            referrerPolicy="no-referrer"
            onError={onIconError}
            className={`h-4 w-4 shrink-0 object-contain ${shapeClass}`}
            loading="lazy"
          />
        ) : (
          <span className="shrink-0 flex items-center justify-center">{brandIcon}</span>
        ))}
      <span
        style={{
          fontFamily: settings.fontFamily || undefined,
          color: effectiveTextColor,
        }}
        className="min-w-0 flex-1 truncate font-medium group-hover:text-orange-500 dark:group-hover:text-white"
      >
        {bookmark.title}
      </span>
      <ExternalLink className="h-3 w-3 shrink-0 opacity-0 transition group-hover:opacity-60 text-neutral-400" />
    </a>
  )
}

export const ZenClockHero = forwardRef<SearchBarHandle, Props>(function ZenClockHero(
  {
    engines,
    settings,
    bookmarks,
    cachedIcons,
    failedDomains,
    query,
    onChangeQuery,
    onSelectEngine,
    onChangeSettings,
    onExitZenMode,
  },
  searchBarRef,
) {
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const scheduleTick = () => {
      const current = new Date()
      setNow(current)
      const msToNextMin = (60 - current.getSeconds()) * 1000 - current.getMilliseconds() + 50
      timer = setTimeout(scheduleTick, msToNextMin)
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        clearTimeout(timer)
        scheduleTick()
      }
    }
    scheduleTick()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  const timeString = useMemo(() => {
    const h = String(now.getHours()).padStart(2, '0')
    const m = String(now.getMinutes()).padStart(2, '0')
    return `${h}:${m}`
  }, [now])

  const dayInfo = useMemo(
    () => getCalendarDayInfo(now, now.getFullYear(), now.getMonth(), now),
    [now],
  )

  const matchingBookmarks = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q || settings.searchFilterBookmarks === false) return []
    return bookmarks
      .filter(
        (b) =>
          b.title.toLowerCase().includes(q) ||
          b.url.toLowerCase().includes(q) ||
          Boolean(b.note?.toLowerCase().includes(q)),
      )
      .slice(0, 8)
  }, [bookmarks, query, settings.searchFilterBookmarks])

  const cardRadius =
    settings.cornerRadius === 'none'
      ? 'rounded-none'
      : settings.cornerRadius === 'md'
        ? 'rounded-xl'
        : 'rounded-2xl'

  return (
    <div
      data-testid="zen-clock-hero"
      className="relative z-10 mx-auto flex min-h-[calc(100vh-3.5rem)] w-full max-w-2xl flex-col items-center justify-center px-3 sm:px-4 pb-16 pt-6"
    >
      {/* Clock + Date Subtitle */}
      <div className="text-center text-white select-none">
        <div
          data-testid="zen-clock-time"
          className="text-6xl sm:text-7xl md:text-8xl font-extralight tracking-tight tabular-nums leading-none drop-shadow-[0_4px_24px_rgba(0,0,0,0.48)]"
        >
          {timeString}
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs sm:text-sm font-medium text-white/90 drop-shadow-[0_2px_10px_rgba(0,0,0,0.55)]">
          <span>
            {dayInfo.month}月{dayInfo.day}日 {WEEKDAYS[now.getDay()]}
          </span>
          <span className="opacity-60">·</span>
          <span>
            农历{dayInfo.lunarMonthName}
            {dayInfo.lunarDayName}
          </span>
          {dayInfo.holiday && (
            <span
              style={{ backgroundColor: 'var(--color-orange-500)' }}
              className="rounded-full px-2 py-0.5 text-[11px] font-semibold text-on-accent shadow-sm"
            >
              {dayInfo.holiday}
            </span>
          )}
        </div>
      </div>

      {/* Centered Search Box */}
      <div className="mt-7 w-full">
        <SearchBar
          ref={searchBarRef}
          engines={engines}
          settings={settings}
          query={query}
          onChangeQuery={onChangeQuery}
          onSelectEngine={onSelectEngine}
          onChangeSettings={onChangeSettings}
        />
      </div>

      {/* Live Quick-Jump Matching Bookmarks when Typing */}
      {matchingBookmarks.length > 0 && (
        <div className={`mt-3 w-full nav-glass p-2.5 text-neutral-800 dark:text-neutral-100 ${cardRadius}`}>
          <div className="mb-1.5 flex items-center justify-between px-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
            <span>匹配书签 ({matchingBookmarks.length})</span>
            <span>点击立即打开</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
            {matchingBookmarks.map((bookmark) => (
              <ZenQuickBookmarkItem
                key={bookmark.id}
                bookmark={bookmark}
                settings={settings}
                cachedIcon={cachedIcons?.[hostnameOf(bookmark.url)]}
                isFailedDomain={failedDomains?.[hostnameOf(bookmark.url)]}
              />
            ))}
          </div>
        </div>
      )}

      {/* Subtle Bottom Return Pill */}
      <button
        type="button"
        data-testid="exit-zen-button"
        onClick={onExitZenMode}
        title="向下滚轮、按 Esc 或双击空白处亦可返回"
        className="mt-10 flex items-center gap-1.5 rounded-full border border-white/25 bg-black/35 dark:bg-black/45 px-4 py-1.5 text-xs font-medium text-white/95 shadow-lg backdrop-blur-md transition hover:bg-black/50 cursor-pointer"
      >
        <ChevronDown className="h-3.5 w-3.5" />
        <span>展开全部书签</span>
      </button>
    </div>
  )
})
