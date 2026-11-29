import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ComponentType, type CSSProperties } from 'react'
import {
  closestCenter,
  pointerWithin,
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import { useShallow } from 'zustand/react/shallow'
import { SEARCH_ENGINES } from './lib/defaults'
import { faviconFor, hostnameOf } from './lib/utils'
import { probeOrigin, probeOriginKey, shouldProbeBookmark } from './lib/reachability'
import { resolveContentWidth } from './lib/contentWidth'
import { useNavStore } from './store/useNavStore'
import type { Bookmark, ThemeMode } from './types'

import { BottomSection } from './components/BottomSection'
import { ConfirmModal } from './components/ConfirmModal'
import { FloatingDock } from './components/FloatingDock'
import { MainCategoryCard } from './components/MainCategoryCard'
import { RightSidebar } from './components/RightSidebar'
import { SearchBar, type SearchBarHandle } from './components/SearchBar'
import type { TabType } from './components/SettingsPanel'
import { getSubIcon } from './components/SubCategorySection'
import { TopNavbar } from './components/TopNavbar'
import { ZenClockHero } from './components/ZenClockHero'
import { DEFAULT_ACCENT, accentInk } from './lib/accent'

function createLazySlot<P extends object>(loader: () => Promise<ComponentType<P>>) {
  let Resolved: ComponentType<P> | null = null
  const load = () =>
    loader().then((comp) => {
      Resolved = comp
      return { default: comp }
    })
  const LazyComp = lazy(load)
  const Slot = (props: P) =>
    Resolved ? (
      <Resolved {...props} />
    ) : (
      <Suspense fallback={null}>
        <LazyComp {...props} />
      </Suspense>
    )
  return { Slot, preload: load }
}

const BookmarkDialogSlot = createLazySlot(() =>
  import('./components/BookmarkDialog').then((m) => m.BookmarkDialog),
)
const BookmarkContextMenuSlot = createLazySlot(() =>
  import('./components/BookmarkContextMenu').then((m) => m.BookmarkContextMenu),
)
const IconPickerModalSlot = createLazySlot(() =>
  import('./components/IconPickerModal').then((m) => m.IconPickerModal),
)
const IconCacheModalSlot = createLazySlot(() =>
  import('./components/IconCacheModal').then((m) => m.IconCacheModal),
)
const SettingsPanelSlot = createLazySlot(() =>
  import('./components/SettingsPanel').then((m) => m.SettingsPanel),
)


const customCollisionDetection: CollisionDetection = (args) => {
  const activeId = String(args.active.id)

  // 1. 如果正在拖拽子分类 (subcat:xxx)，限定只在子分类中进行一维最近中心检测
  // 避免鼠标在窄列侧边栏稍微向右偏时误判到右侧大面积的内容区 (subcat-drop) 或上方版块 (section)，造成频繁闪烁跳跃
  if (activeId.startsWith('subcat:')) {
    const subcatContainers = args.droppableContainers.filter((c) =>
      String(c.id).startsWith('subcat:')
    )
    return closestCenter({
      ...args,
      droppableContainers: subcatContainers,
    })
  }

  // 2. 如果正在拖拽版块 (section:xxx)，限定只在版块 tabs 中检测
  if (activeId.startsWith('section:')) {
    const sectionContainers = args.droppableContainers.filter((c) =>
      String(c.id).startsWith('section:')
    )
    return closestCenter({
      ...args,
      droppableContainers: sectionContainers,
    })
  }

  // 3. 如果正在拖拽顶部主分类 (category:xxx)，限定只在主分类 tabs 中检测
  if (activeId.startsWith('category:')) {
    const categoryContainers = args.droppableContainers.filter((c) =>
      String(c.id).startsWith('category:')
    )
    return closestCenter({
      ...args,
      droppableContainers: categoryContainers,
    })
  }

  // 4. 拖拽普通书签时：优先检测指针直接悬停的具体目标（书签卡片、分类/版块/子分类标签）
  // 避免大面积背景 DropZone 在全局最近中心计算时误吸附，导致同分类内书签排序被吞
  const pointerCollisions = pointerWithin(args)
  if (pointerCollisions.length > 0) {
    const specific = pointerCollisions.find(
      (c) => !String(c.id).startsWith('subcat-drop:'),
    )
    if (specific) return [specific]
    return pointerCollisions
  }

  // 若指针脱离（快速滑动等），优先寻找最近的具体书签/标签，无命中时再回退到全部目标
  const specificContainers = args.droppableContainers.filter(
    (c) => !String(c.id).startsWith('subcat-drop:'),
  )
  const itemCollisions = closestCenter({
    ...args,
    droppableContainers: specificContainers,
  })
  if (itemCollisions.length > 0) {
    return itemCollisions
  }

  return closestCenter(args)
}

export default function App() {
  const {
    ready,
    categories,
    subSections,
    subCategories,
    bookmarks,
    memos,
    totpAccounts,
    scratchpadContent,
    settings,
    searchQuery,
    cachedIcons,
    failedDomains,
    initialize,
    setActiveCategory,
    setActiveSearchEngine,
    setActiveSubSection,
    setActiveSubCategory,
    setActiveWidgetTab,
    setSearchQuery,
    updateSettings,
    toggleSortMode,
    toggleFavorite,
    addCategory,
    updateCategory,
    deleteCategory,
    reorderCategories,
    addSubSection,
    renameSubSection,
    deleteSubSection,
    reorderSubSections,
    addSubCategory,
    renameSubCategory,
    deleteSubCategory,
    reorderSubCategories,
    addBookmark,
    updateBookmark,
    deleteBookmark,
    reorderBookmark,
    moveBookmarkToCategory,
    moveBookmarkToSubCategory,
    addMemo,
    updateMemo,
    toggleMemo,
    deleteMemo,
    addTotpAccount,
    deleteTotpAccount,
    saveScratchpad,
    refreshIcon,
    exportBackup,
    importBackup,
    resetToDefaults,
  } = useNavStore(
    useShallow((s) => ({
      ready: s.ready,
      categories: s.categories,
      subSections: s.subSections,
      subCategories: s.subCategories,
      bookmarks: s.bookmarks,
      memos: s.memos,
      totpAccounts: s.totpAccounts,
      scratchpadContent: s.scratchpadContent,
      settings: s.settings,
      searchQuery: s.searchQuery,
      cachedIcons: s.cachedIcons,
      failedDomains: s.failedDomains,
      initialize: s.initialize,
      setActiveCategory: s.setActiveCategory,
      setActiveSearchEngine: s.setActiveSearchEngine,
      setActiveSubSection: s.setActiveSubSection,
      setActiveSubCategory: s.setActiveSubCategory,
      setActiveWidgetTab: s.setActiveWidgetTab,
      setSearchQuery: s.setSearchQuery,
      updateSettings: s.updateSettings,
      toggleSortMode: s.toggleSortMode,
      toggleFavorite: s.toggleFavorite,
      addCategory: s.addCategory,
      updateCategory: s.updateCategory,
      deleteCategory: s.deleteCategory,
      reorderCategories: s.reorderCategories,
      addSubSection: s.addSubSection,
      renameSubSection: s.renameSubSection,
      deleteSubSection: s.deleteSubSection,
      reorderSubSections: s.reorderSubSections,
      addSubCategory: s.addSubCategory,
      renameSubCategory: s.renameSubCategory,
      deleteSubCategory: s.deleteSubCategory,
      reorderSubCategories: s.reorderSubCategories,
      addBookmark: s.addBookmark,
      updateBookmark: s.updateBookmark,
      deleteBookmark: s.deleteBookmark,
      reorderBookmark: s.reorderBookmark,
      moveBookmarkToCategory: s.moveBookmarkToCategory,
      moveBookmarkToSubCategory: s.moveBookmarkToSubCategory,
      addMemo: s.addMemo,
      updateMemo: s.updateMemo,
      toggleMemo: s.toggleMemo,
      deleteMemo: s.deleteMemo,
      addTotpAccount: s.addTotpAccount,
      deleteTotpAccount: s.deleteTotpAccount,
      saveScratchpad: s.saveScratchpad,
      refreshIcon: s.refreshIcon,
      exportBackup: s.exportBackup,
      importBackup: s.importBackup,
      resetToDefaults: s.resetToDefaults,
    })),
  )

  const searchBarRef = useRef<SearchBarHandle>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [iconCacheOpen, setIconCacheOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<TabType>('appearance')
  const [editingBookmark, setEditingBookmark] = useState<Bookmark | null>(null)
  const [defaultSubCategoryId, setDefaultSubCategoryId] = useState<string | undefined>()
  const [deletingBookmark, setDeletingBookmark] = useState<Bookmark | null>(null)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [iconPickerBookmark, setIconPickerBookmark] = useState<Bookmark | null>(null)
  const [rightSidebarTab, setRightSidebarTab] = useState<'scratchpad' | 'todo' | 'focus'>('scratchpad')
  const [contextMenu, setContextMenu] = useState<{
    bookmark: Bookmark
    x: number
    y: number
  } | null>(null)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  )

  const [systemDark, setSystemDark] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false,
  )

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches)
    setSystemDark(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  const isDark =
    settings.themeMode === 'dark' || (settings.themeMode === 'system' && systemDark)
  const isZenMode = Boolean(settings.zenMode)
  const accentColor = settings.highlightColor || '#ff6900'

  function cycleThemeMode() {
    const current: ThemeMode = settings.themeMode ?? 'light'
    const next: ThemeMode =
      current === 'light' ? 'dark' : current === 'dark' ? 'system' : 'light'
    void updateSettings({ themeMode: next })
  }

  useEffect(() => {
    if (!isZenMode) return
    const hasModalOpen =
      dialogOpen ||
      settingsOpen ||
      iconCacheOpen ||
      Boolean(deletingBookmark) ||
      Boolean(iconPickerBookmark) ||
      Boolean(contextMenu)
    const onWheel = (e: WheelEvent) => {
      if (hasModalOpen || e.deltaY < 28) return
      if (e.target instanceof Element && e.target.closest('.nav-dialog, .no-scrollbar, [role="dialog"]')) return
      void updateSettings({ zenMode: false })
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (hasModalOpen || e.key !== 'Escape') return
      const activeEl = document.activeElement as HTMLElement | null
      if (activeEl?.tagName === 'INPUT' && searchQuery.trim()) return
      void updateSettings({ zenMode: false })
    }
    window.addEventListener('wheel', onWheel, { passive: true })
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('wheel', onWheel)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [
    contextMenu,
    deletingBookmark,
    dialogOpen,
    iconCacheOpen,
    iconPickerBookmark,
    isZenMode,
    searchQuery,
    settingsOpen,
    updateSettings,
  ])

  useEffect(() => {
    void initialize()
  }, [initialize])

  // Dynamically set CSS custom property for global theme accent color
  useEffect(() => {
    document.documentElement.style.setProperty('--accent-color', accentColor)
    const root = document.documentElement
    // 默认橙色保持 Tailwind 原色阶；其余颜色生成整套强调色阶（见 index.css）。
    root.dataset.accent = accentColor.toLowerCase() === DEFAULT_ACCENT ? 'default' : 'custom'
    root.style.setProperty('--accent-ink', accentInk(accentColor))
  }, [accentColor])

  // Dynamically load online web font if specified
  useEffect(() => {
    if (!settings.customFontUrl) return
    const id = 'custom-web-font-link'
    let link = document.getElementById(id) as HTMLLinkElement | null
    if (!link) {
      link = document.createElement('link')
      link.id = id
      link.rel = 'stylesheet'
      document.head.appendChild(link)
    }
    link.href = settings.customFontUrl
  }, [settings.customFontUrl])

  // Apply dark class to documentElement (<html>) so all portals and global elements inherit dark mode
  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark)
  }, [isDark])

  // 字体作用到全部界面：覆盖 Tailwind 的 --font-sans（html 默认字体与 .font-sans 都读它，portal 弹窗也生效）
  const globalFont = settings.fontScope === 'global' ? settings.fontFamily : ''
  useEffect(() => {
    const root = document.documentElement
    if (globalFont) root.style.setProperty('--font-sans', globalFont)
    else root.style.removeProperty('--font-sans')
  }, [globalFont])

  // 对话框通过 portal 挂在 body 下，用 <html data-radius> 控制它们的圆角（与页面卡片分开配置）
  const dialogRadius = settings.dialogCornerRadius ?? settings.cornerRadius
  useEffect(() => {
    document.documentElement.dataset.radius = dialogRadius
  }, [dialogRadius])

  useEffect(() => {
    if (settings.showRightSidebar === false) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        !e.repeat &&
        e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.shiftKey &&
        (e.code === 'Backslash' || e.key === '\\')
      ) {
        e.preventDefault()
        void updateSettings({
          rightSidebarCollapsed: !settings.rightSidebarCollapsed,
        })
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [settings.rightSidebarCollapsed, settings.showRightSidebar, updateSettings])

  useEffect(() => {
    // 首屏后依次预加载常用弹窗（先轻量 BookmarkDialog，再 SettingsPanel），既保持分包又能消除首次点击异步闪烁
    const timer = window.setTimeout(() => {
      void BookmarkDialogSlot.preload().then(() => {
        void SettingsPanelSlot.preload()
      })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [])

  // Bookmarks for active main category (filtered by query if any)
  const activeMainBookmarks = useMemo(() => {
    const q = settings.searchFilterBookmarks === false ? '' : searchQuery.trim().toLowerCase()

    if (q) {
      return bookmarks.filter(
        (b) =>
          b.title.toLowerCase().includes(q) || b.url.toLowerCase().includes(q),
      )
    }

    // ⭐ Special category: 'cat-fav' (Favorites)
    const inCat =
      settings.activeCategoryId === 'cat-fav'
        ? bookmarks.filter((b) => b.isFavorite)
        : bookmarks.filter((b) => b.categoryId === settings.activeCategoryId)

    return [...inCat].sort((a, b) => a.order - b.order)
  }, [bookmarks, settings.activeCategoryId, settings.searchFilterBookmarks, searchQuery])

  const draggingBookmark = draggingId
    ? bookmarks.find((b) => b.id === draggingId)
    : null

  function handleDragStart(event: DragStartEvent) {
    setDraggingId(String(event.active.id))
  }

  function handleDragEnd(event: DragEndEvent) {
    setDraggingId(null)
    const { active, over } = event
    if (!over) return

    const activeId = String(active.id)
    const overId = String(over.id)
    if (activeId === overId) return

    // 1. Top categories reorder
    if (activeId.startsWith('category:') && overId.startsWith('category:')) {
      const activeCatId = activeId.replace('category:', '')
      const overCatId = overId.replace('category:', '')
      void reorderCategories(activeCatId, overCatId)
      return
    }

    // 2. Bottom sections reorder
    if (activeId.startsWith('section:') && overId.startsWith('section:')) {
      const activeSecId = activeId.replace('section:', '')
      const overSecId = overId.replace('section:', '')
      void reorderSubSections(activeSecId, overSecId)
      return
    }

    // 3. Bottom subcategories reorder
    if (activeId.startsWith('subcat:') && overId.startsWith('subcat:')) {
      const activeSubCatId = activeId.replace('subcat:', '')
      const overSubCatId = overId.replace('subcat:', '')
      void reorderSubCategories(activeSubCatId, overSubCatId)
      return
    }

    // 4. Dragging a bookmark
    const isBookmark = bookmarks.some((b) => b.id === activeId)
    if (isBookmark) {
      // 4a. Drop on top category
      if (overId.startsWith('category:')) {
        const catId = overId.replace('category:', '')
        void moveBookmarkToCategory(activeId, catId)
        return
      }

      // 4b. Drop on bottom section tab
      if (overId.startsWith('section:')) {
        const secId = overId.replace('section:', '')
        const matchingSubCats = subCategories
          .filter((sc) => sc.sectionId === secId)
          .sort((a, b) => a.order - b.order)
        const targetSubCat =
          matchingSubCats.find((sc) => sc.id === settings.activeSubCategoryId) ||
          matchingSubCats[0]
        if (targetSubCat) {
          void moveBookmarkToSubCategory(activeId, targetSubCat.id)
        }
        return
      }

      // 4c. Drop on bottom subcategory tab
      if (overId.startsWith('subcat:')) {
        const subCatId = overId.replace('subcat:', '')
        void moveBookmarkToSubCategory(activeId, subCatId)
        return
      }

      // 4d. Drop on bottom grid area
      if (overId.startsWith('subcat-drop:')) {
        const subCatId = overId.replace('subcat-drop:', '')
        void moveBookmarkToSubCategory(activeId, subCatId)
        return
      }

      // 4e. Reorder onto another bookmark
      const overIsBookmark = bookmarks.some((b) => b.id === overId)
      if (overIsBookmark) {
        void reorderBookmark(activeId, overId)
        return
      }
    }
  }

  function openAddDialog(bookmark?: Bookmark, subCategoryId?: string) {
    setEditingBookmark(bookmark ?? null)
    setDefaultSubCategoryId(subCategoryId)
    setDialogOpen(true)
  }

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-neutral-900 text-white">
        <div className="flex items-center gap-2 rounded-xl bg-white/10 px-5 py-3 text-sm backdrop-blur-md">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/20 border-t-white" />
          <span>正在加载个性化导航页...</span>
        </div>
      </div>
    )
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={customCollisionDetection}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
    >
      <div
        onDoubleClick={(e) => {
          if (
            e.target instanceof Element &&
            e.target.closest(
              'header, section, aside, button, a, input, textarea, select, label, [role="dialog"], .nav-glass, .nav-dialog',
            )
          ) {
            return
          }
          void updateSettings({ zenMode: !isZenMode })
        }}
        className={`relative h-screen w-full select-none overflow-hidden font-sans antialiased ${isDark ? 'dark text-neutral-100' : 'text-neutral-800'}`}
        style={{ '--glass-alpha': settings.cardOpacity / 100 } as CSSProperties}
      >
        {/* Wallpaper background image layer */}
        <div
          className="fixed inset-0 bg-cover bg-center transition-[filter] duration-300 pointer-events-none"
          style={{
            backgroundImage: `url("${settings.wallpaperUrl}")`,
            filter: `blur(${settings.wallpaperBlur}px)`,
          }}
        />

        {/* Wallpaper Dim Overlay */}
        <div
          className="fixed inset-0 bg-black pointer-events-none transition-opacity duration-300"
          style={{
            opacity: isDark
              ? Math.max(0.45, settings.wallpaperDim / 100)
              : settings.wallpaperDim / 100,
          }}
        />

        {/* Scrollable App Shell: 独立滚动容器 + scrollbar-gutter: stable，避免滚动条触发时挤压/拉伸页面宽度，同时保持壁纸全屏铺满 */}
        <div className="relative z-10 h-full w-full overflow-y-auto overflow-x-clip [scrollbar-gutter:stable]">
          {/* Top Navbar */}
          <TopNavbar
            avatarUrl={settings.avatarUrl}
            city={settings.weatherCity || '杭州'}
            settings={settings}
            isDark={isDark}
            zenMode={isZenMode}
            onToggleZenMode={() => void updateSettings({ zenMode: !isZenMode })}
            onCycleThemeMode={cycleThemeMode}
            onUpdateCity={(city) => void updateSettings({ weatherCity: city })}
            onOpenSettings={(tab) => {
              if (tab) setSettingsTab(tab)
              setSettingsOpen(true)
            }}
            onOpenProfile={() => {
              setSettingsTab('profile')
              setSettingsOpen(true)
            }}
          />

          {isZenMode ? (
            <ZenClockHero
              ref={searchBarRef}
              engines={SEARCH_ENGINES}
              settings={settings}
              bookmarks={bookmarks}
              cachedIcons={cachedIcons}
              failedDomains={failedDomains}
              query={searchQuery}
              onChangeQuery={setSearchQuery}
              onSelectEngine={setActiveSearchEngine}
              onChangeSettings={updateSettings}
              onExitZenMode={() => void updateSettings({ zenMode: false })}
            />
          ) : (
            <>
              {/* Main Layout Container: Center Workspace + Persistent Right Sidebar */}
              {/* 内容区宽度 = 窗口宽度的百分比（含右侧工作台），小屏始终铺满 */}
              <div
                className="relative z-10 mx-auto flex w-full flex-col xl:flex-row justify-center items-stretch xl:items-start gap-2.5 sm:gap-3 px-2 sm:px-4 lg:pr-14 py-2.5 sm:py-3.5 transition-[width] duration-200"
                style={{ width: `max(${resolveContentWidth(settings)}%, min(100%, 768px))` }}
              >
                {/* Main Content Area */}
                <main className="flex-1 min-w-0 space-y-2.5 sm:space-y-3.5">
                  {/* 1. Search Box */}
                  <SearchBar
                    ref={searchBarRef}
                    engines={SEARCH_ENGINES}
                    settings={settings}
                    query={searchQuery}
                    onChangeQuery={setSearchQuery}
                    onSelectEngine={setActiveSearchEngine}
                    onChangeSettings={updateSettings}
                  />

                {/* 2. Top Main Category Card & 7-column Bookmarks Grid */}
                <MainCategoryCard
              categories={categories}
              activeCategoryId={settings.activeCategoryId}
              bookmarks={activeMainBookmarks}
              isSortMode={settings.isSortMode}
              draggingId={draggingId}
              settings={settings}
              cachedIcons={cachedIcons}
              failedDomains={failedDomains}
              onSelectCategory={setActiveCategory}
              onAddCategory={(name) => void addCategory(name)}
              onDeleteCategory={(id) => void deleteCategory(id)}
              onUpdateCategory={(id, updates) => void updateCategory(id, updates)}
              onToggleSortMode={toggleSortMode}
              onOpenAddBookmark={() => openAddDialog()}
              onContextMenuBookmark={(b, x, y) => setContextMenu({ bookmark: b, x, y })}
              onOpenBookmarkStyle={() => {
                setSettingsTab('bookmarks')
                setSettingsOpen(true)
              }}
              onUpdateSettings={updateSettings}
            />

              {/* 3. Bottom Multi-tier Categories Section + Right Widgets Section */}
              {/* z-20 让工具卡片弹出层盖住上方主分类卡片（未展开下拉时为 z-10）；主分类卡片在弹出菜单时动态提升至 z-30 */}
              <div id="tools-section" className="relative z-20">
              <BottomSection
                subSections={subSections}
                subCategories={subCategories}
                activeSubSectionId={settings.activeSubSectionId}
                activeSubCategoryId={settings.activeSubCategoryId}
              bookmarks={bookmarks}
              cachedIcons={cachedIcons}
              failedDomains={failedDomains}
              settings={settings}
              isSortMode={settings.isSortMode}
              draggingId={draggingId}
                onSelectSubSection={setActiveSubSection}
                onSelectSubCategory={setActiveSubCategory}
                onAddSubSection={(name, icon) => void addSubSection(name, icon)}
                onRenameSubSection={(id, name) => void renameSubSection(id, name)}
                onDeleteSubSection={(id) => void deleteSubSection(id)}
                onAddSubCategory={(secId, name) => void addSubCategory(secId, name)}
                onRenameSubCategory={(id, name) => void renameSubCategory(id, name)}
                onDeleteSubCategory={(id) => void deleteSubCategory(id)}
                onOpenAddBookmark={(subCatId) => openAddDialog(undefined, subCatId)}
                onContextMenuBookmark={(b, x, y) => setContextMenu({ bookmark: b, x, y })}
                totpAccounts={totpAccounts}
                onSelectWidgetTab={setActiveWidgetTab}
                onAddTotp={(name, secret, issuer) =>
                  void addTotpAccount(name, secret, issuer)
                }
                onDeleteTotp={(id) => void deleteTotpAccount(id)}
              />
            </div>
          </main>

            {/* Right Persistent Sidebar: Scratchpad + Todo + Focus */}
            {settings.showRightSidebar !== false && (
              <RightSidebar
                scratchpadContent={scratchpadContent}
                memos={memos}
                settings={settings}
                collapsed={settings.rightSidebarCollapsed}
                activeTab={rightSidebarTab}
                onSelectTab={setRightSidebarTab}
                onToggleCollapse={() =>
                  void updateSettings({
                    rightSidebarCollapsed: !settings.rightSidebarCollapsed,
                  })
                }
                onSaveScratchpad={saveScratchpad}
                onAddMemo={addMemo}
                onUpdateMemo={updateMemo}
                onToggleMemo={toggleMemo}
                onDeleteMemo={deleteMemo}
              />
            )}
          </div>
            </>
          )}
        </div>

        {/* Far Right Floating Quick Dock */}
        {!isZenMode && (
          <FloatingDock
            isSortMode={settings.isSortMode}
            themeMode={settings.themeMode}
            isDark={isDark}
            onToggleTheme={cycleThemeMode}
            onToggleSortMode={toggleSortMode}
            onOpenMemo={() => {
              void updateSettings({ rightSidebarCollapsed: false })
              setRightSidebarTab('todo')
            }}
            onOpenTools={() => {
              const el = document.getElementById('tools-section')
              el?.scrollIntoView({ behavior: 'smooth' })
              setActiveWidgetTab('tools')
            }}
          />
        )}

       {/* Drag Overlay for dragging bookmark item */}
       <DragOverlay
         dropAnimation={{
           duration: 180,
           easing: 'cubic-bezier(0.18, 0.67, 0.6, 1.22)',
         }}
       >
         {draggingBookmark && (
            <div className="flex h-9 w-44 cursor-grabbing items-center gap-2 rounded-lg border border-blue-400 dark:border-blue-500 bg-white/95 dark:bg-[#18181b]/95 px-3 text-xs shadow-2xl backdrop-blur-md">
             <img
               src={
                 draggingBookmark.iconUrl?.trim()
                   ? faviconFor(draggingBookmark.url, draggingBookmark.iconUrl)
                   : (cachedIcons[hostnameOf(draggingBookmark.url)] || faviconFor(draggingBookmark.url))
               }
               alt=""
               className="h-4 w-4 rounded object-contain"
             />
              <span className="truncate font-medium text-neutral-800 dark:text-neutral-100">
               {draggingBookmark.title}
             </span>
           </div>
         )}
         {draggingId?.startsWith('category:') && (() => {
           const cat = categories.find((c) => c.id === draggingId.replace('category:', ''))
           return cat ? (
             <div className="flex items-center gap-1.5 rounded-full bg-white/95 dark:bg-[#18181b]/95 px-3.5 py-1 text-xs font-semibold text-neutral-800 dark:text-neutral-100 shadow-xl border border-blue-400 ring-2 ring-blue-500/30 cursor-grabbing backdrop-blur-md">
               <span className="h-2 w-2 rounded-full" style={{ backgroundColor: cat.color }} />
               <span>{cat.name}</span>
             </div>
           ) : null
         })()}
         {draggingId?.startsWith('section:') && (() => {
           const sec = subSections.find((s) => s.id === draggingId.replace('section:', ''))
           return sec ? (
             <div className="flex items-center gap-1.5 rounded-full bg-white/95 dark:bg-[#18181b]/95 px-3.5 py-1 text-xs font-semibold text-orange-600 dark:text-orange-400 shadow-xl border border-orange-400 ring-2 ring-orange-500/30 cursor-grabbing backdrop-blur-md">
               <span>{sec.name}</span>
             </div>
           ) : null
         })()}
        {draggingId?.startsWith('subcat:') && (() => {
          const sc = subCategories.find((c) => c.id === draggingId.replace('subcat:', ''))
          return sc ? (
            <div className="flex w-[60px] flex-col items-center justify-center rounded-xl bg-white/95 dark:bg-[#18181b]/95 p-2 text-center text-orange-600 dark:text-orange-400 shadow-2xl border border-orange-400 ring-2 ring-orange-500/30 cursor-grabbing scale-105 backdrop-blur-md">
              {getSubIcon(sc.icon, 'h-4 w-4 mb-1 pointer-events-none mx-auto')}
              <span className="text-[11px] leading-tight truncate w-full font-semibold pointer-events-none block">{sc.name}</span>
            </div>
          ) : null
        })()}
       </DragOverlay>

        {/* Right-click Context Menu */}
        {contextMenu && (() => {
          const bm = contextMenu.bookmark
          const groupNames: Array<string | undefined> = []
          if (bm.categoryId) {
            groupNames.push(categories.find((c) => c.id === bm.categoryId)?.name)
          }
          if (bm.subCategoryId) {
            const subCat = subCategories.find((c) => c.id === bm.subCategoryId)
            groupNames.push(subCat?.name)
            if (subCat?.sectionId) {
              groupNames.push(subSections.find((s) => s.id === subCat.sectionId)?.name)
            }
          }
          const isProbed = shouldProbeBookmark(bm, groupNames.filter(Boolean).join(' '))
          return (
            <BookmarkContextMenuSlot.Slot
              bookmark={bm}
              x={contextMenu.x}
              y={contextMenu.y}
              isProbed={isProbed}
              onClose={() => setContextMenu(null)}
              onEdit={(b) => {
                openAddDialog(b)
              }}
              onChangeIcon={(b) => {
                setIconPickerBookmark(b)
              }}
              onDelete={(id) => {
                const target = bookmarks.find((b) => b.id === id)
                if (target) setDeletingBookmark(target)
              }}
              onToggleFavorite={(id) => {
                void toggleFavorite(id)
              }}
              onToggleCheckStatus={(b, nextChecked) => {
                void updateBookmark(b.id, { checkStatus: nextChecked })
                if (nextChecked) {
                  const origin = probeOriginKey(b.url)
                  if (origin) void probeOrigin(origin, true)
                }
              }}
              onRefreshIcon={async (b) => {
                if (b.iconUrl) {
                  await updateBookmark(b.id, { iconUrl: undefined })
                }
                void refreshIcon(hostnameOf(b.url), b.url)
              }}
            />
          )
        })()}

        {/* Direct Icon Picker Modal */}
        {iconPickerBookmark && (
          <IconPickerModalSlot.Slot
            currentIconUrl={iconPickerBookmark.iconUrl}
            onSelectIcon={async (url) => {
              const target = iconPickerBookmark
              await updateBookmark(target.id, { iconUrl: url || undefined })
              if (!url) {
                void refreshIcon(hostnameOf(target.url), target.url)
              }
              setIconPickerBookmark(null)
            }}
            onClose={() => setIconPickerBookmark(null)}
          />
        )}

        {/* Add / Edit Bookmark Modal */}
        {dialogOpen && (
          <BookmarkDialogSlot.Slot
            bookmark={editingBookmark}
            categories={categories}
            subCategories={subCategories}
            defaultCategoryId={settings.activeCategoryId}
            defaultSubCategoryId={defaultSubCategoryId}
            onCancel={() => {
              setDialogOpen(false)
              setDefaultSubCategoryId(undefined)
            }}
            onSubmit={async (values) => {
              if (editingBookmark) {
                await updateBookmark(editingBookmark.id, values)
              } else {
                await addBookmark(values)
              }
            }}
          />
        )}

        {/* Settings Panel Modal */}
        {settingsOpen && (
          <SettingsPanelSlot.Slot
            settings={settings}
            initialTab={settingsTab}
            onClose={() => {
              setSettingsOpen(false)
              setSettingsTab('appearance')
            }}
            onChange={updateSettings}
            onOpenIconCache={() => setIconCacheOpen(true)}
            onExportBackup={exportBackup}
            onImportBackup={importBackup}
            onResetToDefaults={resetToDefaults}
            currentCategory={categories.find((c) => c.id === settings.activeCategoryId)}
            categoryBookmarks={activeMainBookmarks}
          />
        )}

        {iconCacheOpen && (
          <IconCacheModalSlot.Slot
            currentPageBookmarks={activeMainBookmarks}
            onClose={() => setIconCacheOpen(false)}
          />
        )}

      {/* Delete Bookmark Confirm Modal */}
        <ConfirmModal
          open={Boolean(deletingBookmark)}
          isDanger
          title="删除书签确认"
          message={`确定删除书签「${deletingBookmark?.title}」吗？`}
          confirmText="确认删除"
          onConfirm={() => {
            if (deletingBookmark) {
              void deleteBookmark(deletingBookmark.id)
            }
            setDeletingBookmark(null)
          }}
          onCancel={() => setDeletingBookmark(null)}
        />
      </div>
    </DndContext>
  )
}
