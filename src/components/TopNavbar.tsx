import { useEffect, useRef, useState } from 'react'
import {
  Calendar,
  ChevronDown,
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  LayoutGrid,
  MapPin,
  Maximize2,
  Monitor,
  Moon,
  RefreshCw,
  Settings,
  SlidersHorizontal,
  Sun,
  X,
} from 'lucide-react'
import type { Settings as SettingsType } from '../types'
import { fetchWeather, type WeatherIconType, type WeatherInfo } from '../lib/weather'

type Props = {
  avatarUrl?: string
  city?: string
  settings?: SettingsType
  isDark?: boolean
  zenMode?: boolean
  onUpdateCity?: (city: string) => void
  onOpenSettings: (tab?: 'weather') => void
  onOpenProfile: () => void
  onToggleZenMode?: () => void
  onCycleThemeMode?: () => void
}

const POPULAR_CITIES = ['杭州', '北京', '上海', '广州', '深圳', '成都', '武汉', '南京', '西安', '重庆']

export function TopNavbar({
  avatarUrl,
  city = '杭州',
  settings,
  isDark = false,
  zenMode = false,
  onUpdateCity,
  onOpenSettings,
  onOpenProfile,
  onToggleZenMode,
  onCycleThemeMode,
}: Props) {
  const [timeText, setTimeText] = useState('')
  const [compactTimeText, setCompactTimeText] = useState('')
  const [showCityPicker, setShowCityPicker] = useState(false)
  const [customCityInput, setCustomCityInput] = useState('')
  const [weatherInfo, setWeatherInfo] = useState<WeatherInfo | null>(null)
  const [loadingWeather, setLoadingWeather] = useState(false)
  const [weatherError, setWeatherError] = useState<string | null>(null)
  const cityPickerRef = useRef<HTMLDivElement>(null)

  const loadWeather = async (force = false) => {
    setLoadingWeather(true)
    try {
      const info = await fetchWeather(city, settings || {}, { forceRefresh: force })
      setWeatherInfo(info)
      setWeatherError(null)
    } catch (err: any) {
      console.warn('天气获取失败:', err)
      setWeatherError(err.message || '获取失败')
    } finally {
      setLoadingWeather(false)
    }
  }

  useEffect(() => {
    void loadWeather(false)
  }, [city, settings?.weatherProvider, settings?.weatherApiKey, settings?.weatherCustomUrl, settings?.weatherAutoRefreshMinutes])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    function updateTime() {
      const now = new Date()
      const month = String(now.getMonth() + 1).padStart(2, '0')
      const day = String(now.getDate()).padStart(2, '0')
      const hours = String(now.getHours()).padStart(2, '0')
      const minutes = String(now.getMinutes()).padStart(2, '0')
      const weekDays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
      const weekDay = weekDays[now.getDay()]
      setTimeText(`${month} 月 ${day} 日 ${hours}:${minutes} ${weekDay}`)
      setCompactTimeText(`${month}/${day} ${hours}:${minutes} ${weekDay}`)
      const msUntilNextMinute = (60 - now.getSeconds()) * 1000 - now.getMilliseconds() + 50
      timer = setTimeout(updateTime, msUntilNextMinute)
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        clearTimeout(timer)
        updateTime()
      }
    }
    updateTime()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (cityPickerRef.current && !cityPickerRef.current.contains(e.target as Node)) {
        setShowCityPicker(false)
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setShowCityPicker(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [])

  const renderWeatherIcon = (icon?: WeatherIconType) => {
    switch (icon) {
      case 'cloud-sun':
        return <CloudSun className="h-3.5 w-3.5 shrink-0 text-amber-500 ml-0.5" />
      case 'cloud':
        return <Cloud className="h-3.5 w-3.5 shrink-0 text-sky-400 ml-0.5" />
      case 'rain':
        return <CloudRain className="h-3.5 w-3.5 shrink-0 text-blue-400 ml-0.5" />
      case 'lightning':
        return <CloudLightning className="h-3.5 w-3.5 shrink-0 text-amber-400 ml-0.5" />
      case 'snow':
        return <CloudSnow className="h-3.5 w-3.5 shrink-0 text-cyan-300 ml-0.5" />
      case 'fog':
        return <CloudFog className="h-3.5 w-3.5 shrink-0 text-neutral-400 ml-0.5" />
      case 'sun':
      default:
        return <Sun className="h-3.5 w-3.5 shrink-0 text-amber-500 ml-0.5" />
    }
  }

  const themeMode = settings?.themeMode ?? 'light'
  const themeTitle =
    themeMode === 'dark'
      ? '外观：深色（点击切换为跟随系统）'
      : themeMode === 'system'
        ? `外观：跟随系统（当前${isDark ? '深色' : '浅色'}，点击切换为浅色）`
        : '外观：浅色（点击切换为深色）'

  return (
    <header
      className={`sticky top-0 z-40 flex h-11 w-full items-center justify-between gap-2 px-2.5 sm:px-4 text-[13px] transition-colors ${
        zenMode
          ? 'border-b border-transparent bg-white/55 dark:bg-black/30 shadow-none backdrop-blur-sm hover:bg-white/90 dark:hover:bg-[#18181b]/90'
          : 'border-b border-black/5 dark:border-white/10 bg-white/95 dark:bg-[#18181b]/90 shadow-[0_1px_3px_rgba(0,0,0,0.04)] backdrop-blur-md'
      }`}
    >
      {/* Left: Date | Weather | City (Always visible) */}
      <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-3 text-xs text-neutral-600 dark:text-neutral-300">
        <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap tabular-nums font-medium text-neutral-700 dark:text-neutral-200">
          <Calendar className="hidden sm:block h-3.5 w-3.5 shrink-0 text-neutral-400" />
          <span className="sm:hidden">{compactTimeText}</span>
          <span className="hidden sm:inline">{timeText}</span>
        </div>

        <span className="shrink-0 text-neutral-400 dark:text-neutral-600">|</span>

        {/* City & Weather Switcher */}
        <div ref={cityPickerRef} className="relative min-w-0">
          <button
            type="button"
            aria-expanded={showCityPicker}
            onClick={() => setShowCityPicker((prev) => !prev)}
            className="flex max-w-full min-w-0 items-center gap-1 whitespace-nowrap rounded-lg px-1.5 py-1 transition hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 font-medium cursor-pointer"
            title={`点击切换城市或刷新天气 (数据源: ${weatherInfo?.source || (loadingWeather ? '正在获取' : '未连接')})`}
          >
            <MapPin className="h-3 w-3 shrink-0 text-orange-500" />
            <span className="truncate max-w-[4.5rem] sm:max-w-none">{city}</span>
            {renderWeatherIcon(weatherInfo?.icon)}
            <span className="truncate text-neutral-600 dark:text-neutral-400 font-normal">
              {weatherInfo ? (
                `${weatherInfo.weather} ${weatherInfo.temp}`
              ) : loadingWeather ? (
                <span className="text-neutral-400 animate-pulse">加载中...</span>
              ) : weatherError ? (
                <span className="text-neutral-400" title={weatherError}>待更新</span>
              ) : (
                '天气'
              )}
            </span>
            <ChevronDown className="h-3 w-3 shrink-0 text-neutral-400" />
          </button>

          {/* City Picker Dropdown */}
          {showCityPicker && (
            <div className="nav-dialog fixed left-3 right-3 top-12 z-50 w-auto sm:absolute sm:left-0 sm:right-auto sm:top-7 sm:w-72 rounded-2xl border border-neutral-100 dark:border-neutral-800 bg-white dark:bg-[#18181b] p-3.5 text-xs shadow-2xl backdrop-blur-md animate-in fade-in zoom-in-95 duration-100">
              <div className="flex items-center justify-between pb-2 border-b border-neutral-100 dark:border-neutral-800 font-medium text-neutral-800 dark:text-neutral-200">
                <span className="flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 text-orange-500" />
                  <span>切换城市与天气</span>
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    title="立即刷新天气"
                    disabled={loadingWeather}
                    onClick={() => void loadWeather(true)}
                    className="p-1 rounded text-neutral-400 dark:text-neutral-500 hover:text-orange-500 dark:hover:text-orange-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition cursor-pointer"
                  >
                    <RefreshCw className={`h-3 w-3 ${loadingWeather ? 'animate-spin text-orange-500' : ''}`} />
                  </button>
                  <button
                    type="button"
                    aria-label="关闭城市选择"
                    onClick={() => setShowCityPicker(false)}
                    className="p-1 rounded text-neutral-400 dark:text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Current weather summary banner */}
              {weatherInfo && (
                <div className="mt-2 flex items-center rounded-xl bg-orange-50/60 dark:bg-orange-950/20 px-2.5 py-1.5 border border-orange-100 dark:border-orange-900/30 text-[11px]">
                  <div className="flex items-center gap-1.5 font-medium text-neutral-800 dark:text-neutral-200">
                    {renderWeatherIcon(weatherInfo.icon)}
                    <span>{city}</span>
                    <span>{weatherInfo.weather}</span>
                    <span className="font-mono font-bold text-orange-600 dark:text-orange-400">{weatherInfo.temp}</span>
                  </div>
                </div>
              )}

              <div className="mt-2.5">
                <span className="text-[11px] text-neutral-400 block mb-1.5">热门城市：</span>
                <div className="flex flex-wrap gap-1.5">
                  {POPULAR_CITIES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => {
                        onUpdateCity?.(c)
                        setShowCityPicker(false)
                      }}
                      className={`rounded-lg px-2.5 py-1 text-xs transition ${
                        city === c
                          ? 'bg-orange-500 text-on-accent font-medium'
                          : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-neutral-700'
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-3 pt-2 border-t border-neutral-100 dark:border-neutral-800">
                <form
                  className="flex items-center gap-1.5"
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (customCityInput.trim()) {
                      onUpdateCity?.(customCityInput.trim())
                      setCustomCityInput('')
                      setShowCityPicker(false)
                    }
                  }}
                >
                  <input
                    value={customCityInput}
                    onChange={(e) => setCustomCityInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing && e.key === 'Enter') {
                        e.preventDefault()
                      }
                    }}
                    placeholder="输入其他城市..."
                    className="min-w-0 flex-1 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-2.5 py-1.5 text-xs outline-none focus:border-orange-500 text-neutral-800 dark:text-neutral-200"
                  />
                  <button
                    type="submit"
                    disabled={!customCityInput.trim()}
                    className="shrink-0 whitespace-nowrap cursor-pointer rounded-lg bg-orange-500 px-3 py-1.5 text-xs font-medium text-on-accent transition hover:bg-orange-600 disabled:opacity-50"
                  >
                    确认
                  </button>
                </form>
              </div>

              <div className="mt-2.5 pt-2 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => {
                    setShowCityPicker(false)
                    onOpenSettings('weather')
                  }}
                  className="flex items-center gap-1 text-[11px] text-orange-600 dark:text-orange-400 hover:underline cursor-pointer"
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  <span>配置自定义天气 API</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Right side: Zen mode + Theme switcher + Settings button + profile avatar */}
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        <button
          type="button"
          data-testid="zen-mode-toggle"
          onClick={onToggleZenMode}
          aria-label={zenMode ? '退出禅模式，展开全部书签' : '进入禅模式（极简壁纸时钟页）'}
          title={zenMode ? '退出禅模式（显示全部书签）' : '禅模式（极简壁纸时钟页 · 可双击空白处切换）'}
          className={`flex shrink-0 items-center gap-1 whitespace-nowrap rounded border px-2 py-1 text-xs shadow-sm transition ${
            zenMode
              ? 'border-[var(--accent)]/60 bg-[var(--accent)]/15 text-[var(--accent)] hover:bg-[var(--accent)]/25'
              : 'border-neutral-200/90 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-700'
          }`}
        >
          {zenMode ? (
            <LayoutGrid className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <Maximize2 className="h-3.5 w-3.5 shrink-0" />
          )}
          <span className="hidden md:inline">{zenMode ? '书签' : '极简'}</span>
        </button>

        <button
          type="button"
          data-testid="theme-mode-toggle"
          onClick={onCycleThemeMode}
          aria-label={themeTitle}
          title={themeTitle}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-neutral-200/90 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 shadow-sm transition hover:bg-neutral-50 dark:hover:bg-neutral-700"
        >
          {themeMode === 'system' ? (
            <Monitor className="h-3.5 w-3.5 shrink-0" />
          ) : themeMode === 'dark' ? (
            <Moon className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <Sun className="h-3.5 w-3.5 shrink-0" />
          )}
        </button>

        <button
          type="button"
          onClick={() => onOpenSettings()}
          className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-neutral-200/90 dark:border-neutral-700 bg-white dark:bg-neutral-800 px-2 sm:px-2.5 py-1 text-xs text-neutral-700 dark:text-neutral-200 shadow-sm transition hover:bg-neutral-50 dark:hover:bg-neutral-700"
          title="全局界面与壁纸设置"
        >
          <Settings className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden sm:inline">设置</span>
        </button>

        <button
          type="button"
          onClick={onOpenProfile}
          aria-label="个人中心与数据管理"
          title="个人中心与数据管理"
          className="relative shrink-0 cursor-pointer rounded-full transition hover:scale-105"
        >
          <img
            src={avatarUrl || 'https://api.dicebear.com/7.x/bottts/svg?seed=star&backgroundColor=ffd5dc'}
            alt="Profile"
            className="h-7 w-7 rounded-full border-2 border-white object-cover shadow-sm"
          />
          <span className="absolute -bottom-0.5 -right-0.5 flex h-3 w-3 items-center justify-center rounded-full bg-amber-400 text-[8px] text-white">
            ★
          </span>
        </button>
      </div>
    </header>
  )
}
