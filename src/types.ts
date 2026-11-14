export type CornerRadius = 'none' | 'md' | 'xl'
export type ThemeMode = 'light' | 'dark' | 'system'
export type IconShape = 'square' | 'rounded' | 'circle'
export type FallbackIconMode = 'letter' | 'globe' | 'bookmark' | 'custom'
export type WeatherProvider = 'open-meteo' | 'amap' | 'qweather' | 'wttr' | 'custom'

export type CategoryStyle = {
  iconShape: IconShape
  fontSize: number
  isBold: boolean
  isItalic: boolean
  textColor: string
}

export type Category = {
  id: string
  name: string
  color: string
  order: number
}

export type SubSection = {
  id: string
  name: string
  icon: string
  order: number
}

export type SubCategory = {
  id: string
  sectionId: string
  name: string
  icon: string
  order: number
}

export type CachedIcon = {
  domain: string
  dataUrl?: string
  blob?: Blob
  notFound?: boolean
  updatedAt: number
}

export type Bookmark = {
  id: string
  categoryId?: string
  subCategoryId?: string
  title: string
  url: string
  iconUrl?: string
  note?: string
  isPrivate?: boolean
  /** 连通性状态灯覆盖：true=始终探测，false=不探测，undefined=按内网/服务器/GPU/VPN规则自动识别 */
  checkStatus?: boolean
  order: number
  isFavorite?: boolean
  createdAt: number
  updatedAt: number
}

export type SearchEngine = {
  id: string
  name: string
  searchUrl: string
  icon: string
}

export type MemoItem = {
  id: string
  text: string
  done: boolean
  createdAt: number
  updatedAt?: number
  dirty?: boolean
  deletedAt?: number | null
}

export type TotpItem = {
  id: string
  name: string
  issuer?: string
  secret: string
  createdAt: number
}

export type RecentVisit = {
  id: string
  title: string
  url: string
  iconUrl?: string
  visitedAt: number
}

export type SuperPinnedLink = {
  id: string
  title: string
  url: string
  iconUrl?: string
  order: number
}

export type WidgetTab = 'calendar' | 'memo' | 'qrcode' | 'totp' | 'tools'

export type Settings = {
  activeCategoryId: string
  activeSearchEngineId: string
  activeSubSectionId: string
  activeSubCategoryId: string
  activeWidgetTab: WidgetTab
  wallpaperUrl: string
  wallpaperBlur: number
  wallpaperDim: number
  panelOpacity: number
  cardOpacity: number
  isSortMode: boolean
  showNotice: boolean
  // Global typography & styling
  cornerRadius: CornerRadius
  /** 对话框/弹出菜单的圆角；未设置时沿用 cornerRadius（兼容老数据） */
  dialogCornerRadius?: CornerRadius
  iconShape: IconShape
  fontSize: number
  isBold: boolean
  isItalic: boolean
  textColor: string
  fontFamily?: string
  /** 书签西文字体栈（空串=系统默认）；与 fontCjk 一起拼出 fontFamily */
  fontLatin?: string
  /** 书签中文字体栈（空串=按西文风格自动匹配） */
  fontCjk?: string
  /** 字体作用范围：仅书签标题（默认）或全部界面 */
  fontScope?: 'bookmarks' | 'global'
  customFontUrl?: string
  showBookmarkIcon?: boolean
  columnMode?: 'auto' | 'manual'
  manualColumns?: number
  /** @deprecated 旧版像素上限（0=铺满），仅用于迁移到 contentWidth */
  cardWidth?: number
  /** 内容区占窗口宽度的百分比（50–100）；未设置时从 cardWidth 换算 */
  contentWidth?: number
  avatarUrl?: string
  userName?: string
  highlightColor?: string
  weatherCity?: string
  weatherProvider?: WeatherProvider
  weatherApiKey?: string
  weatherCustomUrl?: string
  weatherCustomFieldPath?: string
  weatherCustomTempPath?: string
  weatherAutoRefreshMinutes?: number
  themeMode?: ThemeMode
  /** 极简禅模式（壁纸时钟页） */
  zenMode?: boolean
  /** 自动为内网/服务器/GPU/VPN 书签探测连通性状态灯（默认开启） */
  enableReachabilityCheck?: boolean
  fallbackIconMode?: FallbackIconMode
  defaultPlaceholderIconUrl?: string
  showRightSidebar?: boolean
  rightSidebarCollapsed?: boolean
  showLeftSidebar?: boolean
  leftSidebarCollapsed?: boolean
  /** 在搜索框输入时是否同时过滤下方书签，默认开启 */
  searchFilterBookmarks?: boolean
}

export type NavData = {
  categories: Category[]
  subSections: SubSection[]
  subCategories: SubCategory[]
  bookmarks: Bookmark[]
  memos: MemoItem[]
  totpAccounts: TotpItem[]
  recentVisits?: RecentVisit[]
  superPinnedLinks?: SuperPinnedLink[]
  scratchpadContent?: string
  settings: Settings
}
