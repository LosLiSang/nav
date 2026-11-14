import { composeFontFamily } from './fonts.ts'
import type { SearchEngine, Settings } from '../types.ts'

export const SEARCH_ENGINES: SearchEngine[] = [
  {
    id: 'google',
    name: 'Google',
    searchUrl: 'https://www.google.com/search?q=%s',
    icon: 'google',
  },
  {
    id: 'bing',
    name: 'Bing',
    searchUrl: 'https://www.bing.com/search?q=%s',
    icon: 'bing',
  },
  {
    id: 'baidu',
    name: '百度',
    searchUrl: 'https://www.baidu.com/s?wd=%s',
    icon: 'baidu',
  },
  {
    id: 'stackoverflow',
    name: 'StackOverf...',
    searchUrl: 'https://stackoverflow.com/search?q=%s',
    icon: 'stackoverflow',
  },
  {
    id: 'segmentfault',
    name: 'SegmentF...',
    searchUrl: 'https://segmentfault.com/search?q=%s',
    icon: 'segmentfault',
  },
  {
    id: 'github',
    name: 'GitHub',
    searchUrl: 'https://github.com/search?q=%s',
    icon: 'github',
  },
]

/**
 * 二次元风景预设壁纸：随站点打包在 public/wallpapers（1920×1080），
 * 不依赖外链图床，国内网络也能稳定加载；设置面板用同名 -thumb 小图预览。
 */
const wallpaper = (id: string, name: string) => ({
  id,
  name,
  url: `${import.meta.env?.BASE_URL ?? '/'}wallpapers/${id}.jpg`,
  thumb: `${import.meta.env?.BASE_URL ?? '/'}wallpapers/${id}-thumb.jpg`,
})

export const WALLPAPER_PRESETS = [
  wallpaper('summer-beach', '夏日海滩'),
  wallpaper('sunny-pier', '晴空码头'),
  wallpaper('dusk-cabin', '黄昏小屋'),
  wallpaper('riverside-bench', '河畔长椅'),
  wallpaper('moonlit-bay', '月夜海湾'),
  wallpaper('forest-night', '林间夜灯'),
  wallpaper('flying-castle', '天空之城'),
  wallpaper('cloud-sea', '云海少女'),
]

export const DEFAULT_SETTINGS: Settings = {
  activeCategoryId: 'cat-prod',
  activeSearchEngineId: 'google',
  activeSubSectionId: 'sec-tools',
  activeSubCategoryId: 'sub-mail',
  activeWidgetTab: 'calendar',
  wallpaperUrl: WALLPAPER_PRESETS[0].url,
  wallpaperBlur: 0,
  wallpaperDim: 15,
  panelOpacity: 92,
  cardOpacity: 98,
  isSortMode: false,
  showNotice: true,
  cornerRadius: 'none',
  iconShape: 'square',
  fontSize: 13,
  isBold: false,
  isItalic: false,
  textColor: '#1f2937',
  fontFamily: composeFontFamily(),
  customFontUrl: '',
  showBookmarkIcon: true,
  columnMode: 'auto',
  manualColumns: 7,
  avatarUrl: 'https://api.dicebear.com/7.x/bottts/svg?seed=star&backgroundColor=ffd5dc',
  userName: 'Nav 探索者',
  highlightColor: '#ff6900',
  weatherCity: '杭州',
  weatherProvider: 'open-meteo',
  weatherApiKey: '',
  weatherCustomUrl: '',
  weatherCustomFieldPath: '',
  weatherCustomTempPath: '',
  weatherAutoRefreshMinutes: 30,
  themeMode: 'light',
  fallbackIconMode: 'letter',
  defaultPlaceholderIconUrl: '',
  showRightSidebar: true,
  rightSidebarCollapsed: false,
  showLeftSidebar: false,
  leftSidebarCollapsed: true,
  searchFilterBookmarks: true,
}
