'use client'

// Task 71 — PROFESSIONAL SIDEBAR NAVIGATION (user directive: "Navigation ko side pr kr do,
// upr acha nai lag rha") — Task 70 ka dark top bar ab LEFT SIDEBAR ban gaya hai:
//   1) DARK SIDEBAR (slate-900, w-264px): brand | module-wise grouped nav (sab pages hamesha
//      visible — hover-dropdown ki zaroorat khatam) | neeche user chip + logout
//   2) TOP STRIP (h-12, white): collapse toggle (desktop) / hamburger (mobile) + breadcrumb
//      Module / Page + ⌘K quick search + date chip
//   3) COLLAPSED RAIL (w-72px): sirf icons (title tooltip) — 1366px laptops ko content width
//      milta hai; choice localStorage mein persist hoti hai.
//   4) MOBILE (<lg): sidebar drawer ban kar slide-in hota hai (overlay click / Esc / item
//      click par band). Drawer mein nav hamesha full labels ke sath.
// - Emerald/teal brand wahi (user choice, Task 70 se continuity). Active item = emerald
//   gradient pill + white text; group headers uppercase slate.
// - Task 65-b rule INTACT: har nav item REAL <Link> hai — right-click copy link, middle
//   click new tab, Ctrl/Cmd click sab native browser behavior karta hai.
// - Task 49 rule INTACT: purchase-entry ke adhoore draft par navigation confirm guard.
// - ⌘K / Ctrl+K QuickNav dialog wahi (Task 70) — fuzzy search + keyboard nav + draft guard.
// Role model wahi (Task 22): MEGA_ADMIN = sirf Distributor Accounts, SALESMAN = apna app.

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter, usePathname } from 'next/navigation'
import { useDMS, loadSession, saveSession } from '@/lib/dms-store'
import { VIEW_PATH, viewFromPath } from '@/lib/dms-nav'
import { SalesmanApp } from './salesman-app'
import { QuickNav } from './quick-nav'
import { ThemeToggle } from './theme-toggle'
import { MaintenanceScreen } from './maintenance-screen'
import {
  LayoutDashboard, ShoppingCart, Warehouse, Package, Store, Network, Route,
  Users, Gift, Undo2, BarChart3, Package2, LogOut, Building2, PackageX,
  ClipboardList, FileStack, Wallet, BookText, BookLock, HandCoins, Landmark,
  Database, Map as MapIcon, TrendingUp, Receipt, ReceiptText, Target, Boxes, Coins, ScrollText, Tags, Layers,
  Settings as SettingsIcon, ChevronRight, ChevronLeft, Search, Calendar, Menu, PanelLeftClose, PanelLeftOpen, X,
  Activity, Wrench, NotebookPen, Hourglass, MapPinned, PackageCheck, ClipboardCheck,
} from 'lucide-react'

// group = sidebar section header — items usi order mein neeche aate hain
// desc = QuickNav (⌘K) search ke liye 1-line explanation
// Task 22 role model: MEGA_ADMIN = sirf Distributor Accounts console (business data locked);
// DISTRIBUTOR = poora business portal (apne data par), SALESMAN = field app.
const NAV: { key: string; label: string; icon: typeof LayoutDashboard; roles: string[]; group: string; desc?: string }[] = [
  // Mega Admin — sirf account management, koi business view nahi
  { key: 'mega-accounts', label: 'Distributor Accounts', icon: Landmark, roles: ['MEGA_ADMIN'], group: 'Overview', desc: 'Sab distributors ke accounts' },
  { key: 'backup', label: 'Backup & Safety', icon: Database, roles: ['MEGA_ADMIN'], group: 'Overview', desc: 'Data safety & restore' },
  // Task 128 — error capture + uptime + maintenance (portal-only monitoring)
  { key: 'system', label: 'System Health', icon: Activity, roles: ['MEGA_ADMIN'], group: 'Overview', desc: 'Errors, DB status aur maintenance mode' },
  // Overview
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, roles: ['DISTRIBUTOR'], group: 'Overview', desc: 'Aaj ka business snapshot' },
  // Sales — rozana cycle order: booking → bills → van → cash settlement
  { key: 'orders', label: 'Orders', icon: ShoppingCart, roles: ['DISTRIBUTOR'], group: 'Sales', desc: 'Order booking & history' },
  { key: 'unprocessed', label: 'Unprocessed Bills', icon: ClipboardList, roles: ['DISTRIBUTOR'], group: 'Sales', desc: 'Pending bills process karein' },
  { key: 'summaries', label: 'Delivery Summaries', icon: FileStack, roles: ['DISTRIBUTOR'], group: 'Sales', desc: 'Van delivery status' },
  { key: 'settlement', label: 'Settlement', icon: Wallet, roles: ['DISTRIBUTOR'], group: 'Sales', desc: 'Cash & udhaar hisaab' },
  // Task 33 — posted (settled) summaries ki history apna page — settlement page par sirf unsettled kaam
  { key: 'posted-summaries', label: 'Posted Summaries', icon: ReceiptText, roles: ['DISTRIBUTOR'], group: 'Sales', desc: 'Settled summaries history — cash, udhaar, returns' },
  // Recovery Section — khata / wapasi / returns (user directive: "Finance" ka naam "Recovery Section" rakho)
  { key: 'ledgers', label: 'Shop Ledgers', icon: BookText, roles: ['DISTRIBUTOR'], group: 'Recovery Section', desc: 'Har shop ka khata' },
  { key: 'recovery', label: 'Recovery (Wasooli)', icon: HandCoins, roles: ['DISTRIBUTOR'], group: 'Recovery Section', desc: 'Wasooli & pending amounts' },
  { key: 'returns', label: 'Returns & Claims', icon: Undo2, roles: ['DISTRIBUTOR'], group: 'Recovery Section', desc: 'Wapasi & claims' },
  // Task 69 — Reports APNA POORA MODULE — har report ka apna URL
  { key: 'reports', label: 'Overview', icon: BarChart3, roles: ['DISTRIBUTOR'], group: 'Reports', desc: 'Sab reports ka KPI snapshot' },
  { key: 'reports-sales-profit', label: 'Sales & Profit', icon: TrendingUp, roles: ['DISTRIBUTOR'], group: 'Reports', desc: 'Revenue vs profit analysis' },
  // Task 157 — Brand Wise Sale report tile (pehle sirf /reports/brand-sale URL tha, sidebar mein nazar nai aata tha)
  { key: 'reports-brand-sale', label: 'Brand Wise Sale', icon: Tags, roles: ['DISTRIBUTOR'], group: 'Reports', desc: 'Selective brands ki sale — strike rate, shops & locations' },
  // Task 159 — Channel Wise Sale report tile (shop channel select kar ke specific category ki sale)
  { key: 'reports-channel-sale', label: 'Channel Wise Sale', icon: Layers, roles: ['DISTRIBUTOR'], group: 'Reports', desc: 'Shop channels (Retail/Wholesale) ki sale — booker performance, contribution %' },
  { key: 'reports-sku-profit', label: 'SKU Profit', icon: Coins, roles: ['DISTRIBUTOR'], group: 'Reports', desc: 'Har SKU: cost, sale, profit, margin %' },
  { key: 'reports-zero-purchase', label: 'Zero Purchase', icon: ShoppingCart, roles: ['DISTRIBUTOR'], group: 'Reports', desc: 'Dead shops 30/60/90 din' },
  { key: 'reports-tax', label: 'Tax (GST/WHT)', icon: Receipt, roles: ['DISTRIBUTOR'], group: 'Reports', desc: 'GST summary & FBR annex' },
  { key: 'reports-recovery', label: 'Recovery', icon: HandCoins, roles: ['DISTRIBUTOR'], group: 'Reports', desc: 'Wasooli performance report' },
  { key: 'reports-credit', label: 'Credit Book', icon: BookLock, roles: ['DISTRIBUTOR'], group: 'Reports', desc: 'Shop-wise udhaar khata + credit limit' },
  { key: 'reports-targets', label: 'Targets', icon: Target, roles: ['DISTRIBUTOR'], group: 'Reports', desc: 'Booker targets & achievement' },
  { key: 'reports-stock', label: 'Stock', icon: Boxes, roles: ['DISTRIBUTOR'], group: 'Reports', desc: 'Stock on hand & expiring' },
  { key: 'reports-booker-perf', label: 'Booker Perf', icon: Users, roles: ['DISTRIBUTOR'], group: 'Reports', desc: 'Team scorecard' },
  { key: 'reports-company-purchase', label: 'Purchases', icon: Building2, roles: ['DISTRIBUTOR'], group: 'Reports', desc: 'Company procurement report' },
  { key: 'reports-returns-claims', label: 'Returns', icon: Undo2, roles: ['DISTRIBUTOR'], group: 'Reports', desc: 'Returns & claims report' },
  // Task 30 — Damage & Expiry Floor apni report tile (pehle sirf Returns ke andar section tha — nazar nai aati thi)
  { key: 'reports-floor-stock', label: 'Damage & Expiry Floor', icon: PackageX, roles: ['DISTRIBUTOR'], group: 'Reports', desc: 'Floor par jama damage/expired stock (inventory ke baghair)' },
  { key: 'reports-top-shops', label: 'Top Shops', icon: Store, roles: ['DISTRIBUTOR'], group: 'Reports', desc: 'Sab se baray buyers' },
  // Task 131 — naye reports (Day Book / Aging / Visits / Fill Rate)
  { key: 'reports-day-book', label: 'Day Book', icon: NotebookPen, roles: ['DISTRIBUTOR'], group: 'Reports', desc: 'Roz ka hisaab — bills, cash, wasooli' },
  { key: 'reports-aging', label: 'Aging 30/60/90', icon: Hourglass, roles: ['DISTRIBUTOR'], group: 'Reports', desc: 'Kitna udhaar kitna purana' },
  { key: 'reports-visits', label: 'Visit Compliance', icon: MapPinned, roles: ['DISTRIBUTOR'], group: 'Reports', desc: 'PJP plan vs actual visits' },
  { key: 'reports-fill-rate', label: 'Fill Rate', icon: PackageCheck, roles: ['DISTRIBUTOR'], group: 'Reports', desc: 'Manga vs mila — supply gap' },
  // Stock & Catalog — stock aur items
  { key: 'inventory', label: 'Inventory', icon: Warehouse, roles: ['DISTRIBUTOR'], group: 'Stock & Catalog', desc: 'Live stock levels' },
  { key: 'products', label: 'Products', icon: Package, roles: ['DISTRIBUTOR'], group: 'Stock & Catalog', desc: 'Items, rates & cartons' },
  { key: 'schemes', label: 'Schemes & Promotions', icon: Gift, roles: ['DISTRIBUTOR'], group: 'Stock & Catalog', desc: 'Promotions & offers' },
  // Field Operations — routes / dukaanein / team
  // Task 143-b — PJP page KHATAM (user: "us page ka koi kaam nai, khatam kr do"):
  // Task 82 se route AUTO hai (Outlets par booker+din assign) — booker app /api/pjp/today se
  // aaj ki route khud banati hai, dashboard KPIs + Visit Compliance report + Visit Map waise hi chalte rahenge.
  { key: 'outlets', label: 'Outlets', icon: Store, roles: ['DISTRIBUTOR', 'SALESMAN'], group: 'Field Operations', desc: 'Shops & booker assignment' },
  // Task 85 — booker ne jo nayi shops tag ki (offline app/web), admin yahan approve karta hai
  { key: 'new-shops', label: 'New Shops', icon: Store, roles: ['DISTRIBUTOR'], group: 'Field Operations', desc: 'Booker-tagged shops — approval & edit' },
  { key: 'field-force', label: 'Field Force', icon: Users, roles: ['DISTRIBUTOR'], group: 'Field Operations', desc: 'Order bookers team' },
  { key: 'visit-map', label: 'Visit Map', icon: MapIcon, roles: ['DISTRIBUTOR'], group: 'Field Operations', desc: 'Live location tracking' },
  // Task 144 — sab shops ki locations ek dedicated map par (GPS pin health ke sath)
  { key: 'shops-map', label: 'Shops Map', icon: MapPinned, roles: ['DISTRIBUTOR'], group: 'Field Operations', desc: 'Sab shops ki locations ek map par' },
  // Task 144 — booker-wise aaj ki shops: visit hui / miss hui / order bana ya nahi
  { key: 'coverage', label: 'Aaj ki Coverage', icon: ClipboardCheck, roles: ['DISTRIBUTOR'], group: 'Field Operations', desc: 'Booker-wise aaj ki shops — visit, missed aur order status' },
  // Task 162 — booker sync activity: manual sync (Sync Up/Down) ka time-record — kon market me hy
  { key: 'sync-activity', label: 'Booker Sync Activity', icon: Activity, roles: ['DISTRIBUTOR'], group: 'Field Operations', desc: 'Kaun booker kis time market me hy — Sync Up/Down times' },
  // Business Network — company aur distribution tree
  { key: 'companies', label: 'Companies (Procurement)', icon: Building2, roles: ['DISTRIBUTOR'], group: 'Business Network', desc: 'Procurement & purchase rates' },
  { key: 'distributors', label: 'My Network', icon: Network, roles: ['DISTRIBUTOR'], group: 'Business Network', desc: 'Distribution network tree' },
  // Task 78 — System: distributor apni profile + bill/tax settings khud manage kare
  // Task 129 — MEGA_ADMIN ko bhi Settings (apna password change karne ke liye)
  { key: 'settings', label: 'Settings', icon: SettingsIcon, roles: ['DISTRIBUTOR', 'MEGA_ADMIN'], group: 'System', desc: 'Profile, bill print, tax rates & password' },
  // Task 35 — audit log: website par har activity ka record (distributor apni, mega sab)
  { key: 'audit', label: 'Audit Log', icon: ScrollText, roles: ['DISTRIBUTOR', 'MEGA_ADMIN'], group: 'System', desc: 'Har activity ka record — login, bills, settlement, returns' },
  // SALESMAN top nav tak pohanchta hi nahi (SalesmanApp render hota hai) — sirf type fallback
  { key: 'sales-app', label: 'Order Booker App', icon: Package2, roles: ['SALESMAN'], group: 'Overview', desc: 'Field app for bookers' },
]

type NavKey = string & keyof typeof VIEW_PATH
type NavEntry = { key: string; label: string; icon: typeof LayoutDashboard }
type NavModule = { name: string; icon: typeof LayoutDashboard; items: NavEntry[] }

// Modules (sidebar sections) — upar se neeche yahi order
const MODULES: { name: string; icon: typeof LayoutDashboard }[] = [
  { name: 'Overview', icon: LayoutDashboard },
  { name: 'Sales', icon: ShoppingCart },
  { name: 'Recovery Section', icon: Wallet },
  { name: 'Reports', icon: BarChart3 },
  { name: 'Stock & Catalog', icon: Package },
  { name: 'Field Operations', icon: Route },
  { name: 'Business Network', icon: Network },
  { name: 'System', icon: SettingsIcon },
]

// Task 71 — sidebar ki grouped list (desktop expanded / collapsed rail / mobile drawer
// teeno isi ek component se render hote hain — markup duplicate nahi hota).
function SidebarNav({ modules, activeKey, collapsed, itemClick, openGroups, toggleGroup }: {
  modules: NavModule[]
  activeKey: string
  collapsed: boolean
  itemClick: (key: string) => (e: React.MouseEvent) => void
  openGroups: Record<string, boolean>
  toggleGroup: (name: string) => void
}) {
  return (
    <>
      {modules.map((m) => {
        // Task 72 — FOLDER/ACCORDION groups (user request): header click se group ka
        // drop-down khulta/band hota hai (smooth grid-rows animation). Task 138 —
        // SINGLE-OPEN accordion: ek waqt mein sirf EK folder khula rehta hai, doosra
        // kholte hi pehla apne aap band/shrink ho jata hai. Folder ke andar active page
        // ho aur folder band ho to header par emerald DOT nazar aata hai.
        const hasActive = m.items.some((i) => i.key === activeKey)
        if (collapsed) {
          // Icon-only rail — folders yahan apply nahi hote, group divider + icons
          return (
            <div key={m.name}>
              <div className="mx-4 my-2 h-px bg-white/10" aria-hidden />
              {m.items.map((n) => {
                const on = n.key === activeKey
                return (
                  <Link
                    key={n.key}
                    href={VIEW_PATH[n.key as NavKey]}
                    onClick={itemClick(n.key)}
                    title={n.label}
                    className={`mx-auto my-0.5 flex h-9 w-9 items-center justify-center rounded-lg transition-colors ${
                      on
                        ? 'bg-[#eef2fb] text-[#10182b] shadow-[0_6px_16px_-8px_rgba(0,0,0,0.5)]'
                        : 'text-slate-400 hover:bg-white/5 hover:text-white'
                    }`}
                  >
                    <n.icon className="h-4 w-4" />
                  </Link>
                )
              })}
            </div>
          )
        }
        const open = openGroups[m.name] ?? false
        return (
          <div key={m.name}>
            {/* Folder header — click se drop-down (chevron rotate + body animate) */}
            <button
              type="button"
              onClick={() => toggleGroup(m.name)}
              aria-expanded={open}
              title={`${m.name} — ${m.items.length} pages`}
              className={`group/h mt-1 flex w-full items-center gap-1.5 rounded-lg px-2.5 py-2 text-[10.5px] font-bold uppercase tracking-widest transition-colors ${
                open || hasActive ? 'text-slate-300' : 'text-slate-500 hover:bg-white/5 hover:text-slate-200'
              }`}
            >
              <ChevronRight className={`h-3 w-3 shrink-0 transition-transform duration-200 ${open ? 'rotate-90 text-emerald-400' : ''}`} />
              <span className="min-w-0 flex-1 truncate text-left">{m.name}</span>
              {hasActive && !open && (
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]" aria-label="active page andar hai" />
              )}
              <span className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold tracking-normal transition-colors ${
                open ? 'bg-emerald-500/15 text-emerald-300' : 'bg-white/5 text-slate-500 group-hover/h:text-slate-400'
              }`}>
                {m.items.length}
              </span>
            </button>
            {/* Folder body — grid-rows 0fr→1fr smooth height animation */}
            <div
              className="grid transition-[grid-template-rows] duration-200 ease-out"
              style={{ gridTemplateRows: open ? '1fr' : '0fr' }}
            >
              <div className="min-h-0 overflow-hidden">
                {m.items.map((n) => {
                  const on = n.key === activeKey
                  return (
                    <Link
                      key={n.key}
                      href={VIEW_PATH[n.key as NavKey]}
                      onClick={itemClick(n.key)}
                      className={`group/i mt-0.5 flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] transition-colors ${
                        on
                          ? 'bg-[#eef2fb] font-semibold text-[#10182b] shadow-[0_6px_16px_-8px_rgba(0,0,0,0.5)]'
                          : 'font-medium text-slate-400 hover:bg-white/5 hover:text-white'
                      }`}
                    >
                      <n.icon className={`h-4 w-4 shrink-0 ${on ? 'text-[#2a4fd0]' : 'text-slate-500 group-hover/i:text-emerald-300'}`} />
                      <span className="min-w-0 flex-1 truncate">{n.label}</span>
                    </Link>
                  )
                })}
              </div>
            </div>
          </div>
        )
      })}
    </>
  )
}

// Brand block — sidebar/drawer dono use karte hain
function SidebarBrand({ collapsed }: { collapsed: boolean }) {
  return (
    <div className={`flex h-14 shrink-0 items-center gap-2.5 border-b border-white/10 ${collapsed ? 'justify-center px-0' : 'px-4'}`}>
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#f0a83f] to-[#e3952a] shadow-[0_8px_20px_-8px_rgba(227,149,42,0.55)]">
        <Package2 className="h-4.5 w-4.5 text-white" />
      </span>
      {!collapsed && (
        <>
          <span className="text-[15px] font-bold tracking-tight text-white">DistriFlow</span>
          <span className="rounded border border-emerald-400/30 bg-emerald-400/10 px-1.5 py-0.5 text-[9px] font-bold tracking-widest text-emerald-300">ERP</span>
        </>
      )}
    </div>
  )
}

export function DMSApp({ children }: { children: React.ReactNode }) {
  const { user, setUser, purchaseDraftDirty, orderDraftDirty } = useDMS()
  const router = useRouter()
  const pathname = usePathname()
  const [mounted, setMounted] = useState(false)
  const [quickOpen, setQuickOpen] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  // Task 127 — session 503 maintenance payload → full-screen maintenance screen
  const [maint, setMaint] = useState<{ until: string | null; note: string | null } | null>(null)
  // Task 72 — folder (accordion) open/close state: kaunse module folders khule hain
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({})
  const [groupsInit, setGroupsInit] = useState(false)

  // Task 65: active view URL se — refresh/back/forward sab par sahi section milta hai
  const activeView = viewFromPath(pathname ?? '/')
  // Task 70: purchase-entry full-page form hai — nav highlight uske parent module
  // (Stock & Catalog) par rakhein, warna koi tab active nazar nahi aata.
  // Task 31: /orders/new (order booking full page) bhi wahi — parent 'orders' module.
  const highlightView = activeView === 'purchase-entry' ? 'products' : activeView === 'orders-new' ? 'orders' : activeView
  // Task 72: active page ka module folder — NAV ke group field se (hooks ke pehle
  // chahiye kyunki early returns ke baad wala activeModule effects mein allowed nahi)
  const activeModuleName = useMemo(
    () => NAV.find((n) => n.key === highlightView)?.group ?? 'Overview',
    [highlightView]
  )

  // Task 72: pehli mount par localStorage se folders restore. Task 138 — SINGLE-OPEN
  // migration: purana data (Task 72 multi-open) mein 2+ folders true ho sakte hain —
  // sirf pehla khula folder rakhte hain, baqi band. Kuch save nahi to sab folders band
  // (default), active folder neeche wale effect se auto-open hoga.
  useEffect(() => {
    let saved: Record<string, boolean> | null = null
    try {
      const raw = localStorage.getItem('dms_sidebar_groups')
      if (raw) saved = JSON.parse(raw) as Record<string, boolean>
    } catch { /* corrupt JSON — default par gir jao */ }
    queueMicrotask(() => {
      const firstOpen = saved ? Object.keys(saved).find((k) => saved?.[k]) : undefined
      setOpenGroups(firstOpen ? { [firstOpen]: true } : {})
      setGroupsInit(true)
    })
  }, [])

  // Task 72: jis module ki page khuli hai uska folder HAMESHA khula (navigation par
  // auto-open). Task 138 — strict accordion: naya folder khulte hi pehla wala apne aap
  // band ho jata hai, sirf jis par kaam ho raha hai wohi khula rehta hai.
  // (queueMicrotask — set-state-in-effect lint rule ke mutabiq, codebase ka established pattern)
  useEffect(() => {
    if (!groupsInit) return
    queueMicrotask(() => {
      setOpenGroups((prev) => (prev[activeModuleName] ? prev : { [activeModuleName]: true }))
    })
  }, [activeModuleName, groupsInit])

  // Task 138 — openGroups ka har change localStorage se SYNC rakhna: nav effect ka
  // folder-flip bhi persist hota hai (warna stored value purana folder dikhati rehti
  // thi — reload par pehle galat folder khulta, phir effect theek karta tha). groupsInit
  // ke baad hi chalta hai taake restore se pehle {} likh kar saved data ura na de.
  useEffect(() => {
    if (!groupsInit) return
    const openName = Object.keys(openGroups).find((k) => openGroups[k])
    try { localStorage.setItem('dms_sidebar_groups', JSON.stringify(openName ? { [openName]: true } : {})) } catch {}
  }, [openGroups, groupsInit])

  // Folder header click — Task 138 SINGLE-OPEN accordion: folder khula to pehle se
  // khula wala apne aap band (sirf ek hi khula rehta hai); khule folder par click
  // karne se wo band ho jata hai (sab band — emerald dot active page dikhata rehta hai).
  // State + localStorage dono update (open folder naya reload par wahi milega).
  function toggleGroup(name: string) {
    const next: Record<string, boolean> = openGroups[name] ? {} : { [name]: true }
    setOpenGroups(next)
    try { localStorage.setItem('dms_sidebar_groups', JSON.stringify(next)) } catch {}
  }

  // Task 71: collapsed rail ki choice persist — mount ke baad localStorage se (SSR safe).
  useEffect(() => {
    const saved = localStorage.getItem('dms_sidebar_collapsed') === '1'
    queueMicrotask(() => setCollapsed(saved))
  }, [])

  function toggleCollapsed() {
    // Task 73: closure-based (Task 72 toggleGroup jaisa) — pure updater + side-effect alag
    const next = !collapsed
    setCollapsed(next)
    try { localStorage.setItem('dms_sidebar_collapsed', next ? '1' : '0') } catch {}
  }

  // Task 73 — Ctrl+B / Cmd+B sidebar collapse toggle (VS Code standard shortcut —
  // power users keyboard se sidebar collapse/expand kar sakte hain)
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        setCollapsed((v) => {
          try { localStorage.setItem('dms_sidebar_collapsed', v ? '0' : '1') } catch {}
          return !v
        })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Drawer Esc par band (mobile)
  useEffect(() => {
    if (!drawerOpen) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setDrawerOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawerOpen])

  // Task 65-b: Link ke sath navigation khud <a href> karta hai — onClick sirf Task 49/31
  // ke draft confirm guards hain (purchase-entry + orders-new). Sirf plain left-click par
  // chalta hai; Ctrl/Cmd click, middle-click, right-click → native browser behavior.
  function guardNavClick(target: string) {
    return (e: React.MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      if (activeView === 'purchase-entry' && target !== 'purchase-entry' && purchaseDraftDirty) {
        const ok = window.confirm('Purchase invoice form mein adhoora data hai — draft auto-save ho chuka hai, wapas aaoge to poora milega.\n\nPhir bhi page chhorein?')
        if (!ok) e.preventDefault()
      }
      // Task 31: order booking full page ka draft guard (purchase-entry jaisa hi)
      if (activeView === 'orders-new' && target !== 'orders-new' && orderDraftDirty) {
        const ok = window.confirm('Order form mein adhoora data hai — draft auto-save ho chuka hai, wapas aaoge to poora milega.\n\nPhir bhi page chhorein?')
        if (!ok) e.preventDefault()
      }
    }
  }

  // Drawer ke items par: wahi guard + navigation hue to drawer band
  function drawerNavClick(target: string) {
    return (e: React.MouseEvent) => {
      guardNavClick(target)(e)
      if (!e.defaultPrevented) setDrawerOpen(false)
    }
  }

  // QuickNav (⌘K) navigation — router.push wala rasta; yahan bhi wahi draft guards.
  function quickNavigate(key: string) {
    if (activeView === 'purchase-entry' && key !== 'purchase-entry' && purchaseDraftDirty) {
      const ok = window.confirm('Purchase invoice form mein adhoora data hai — draft auto-save ho chuka hai, wapas aaoge to poora milega.\n\nPhir bhi page chhorein?')
      if (!ok) return
    }
    // Task 31: order booking full page ka draft guard
    if (activeView === 'orders-new' && key !== 'orders-new' && orderDraftDirty) {
      const ok = window.confirm('Order form mein adhoora data hai — draft auto-save ho chuka hai, wapas aaoge to poora milega.\n\nPhir bhi page chhorein?')
      if (!ok) return
    }
    setQuickOpen(false)
    router.push(VIEW_PATH[key as NavKey] ?? '/')
  }

  // Task 70: ⌘K / Ctrl+K → QuickNav dialog
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setQuickOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    const s = loadSession()
    queueMicrotask(() => {
      if (s) setUser(s)
      setMounted(true)
    })
  }, [setUser])

  // Task 65 — cookie session verify/refresh: localStorage cache ke sath server-side
  // source of truth. 401 (cookie expire/gayab + DB mein user nahi) → force logout.
  useEffect(() => {
    if (!mounted) return
    let alive = true
    ;(async () => {
      try {
        const res = await fetch('/api/auth/session', { method: 'POST' })
        if (!alive) return
        if (res.ok) {
          const data = (await res.json()) as { user: Parameters<typeof setUser>[0] }
          if (data.user) {
            setMaint(null)
            setUser(data.user)
            saveSession(data.user)
          }
        } else if (res.status === 503) {
          // Task 127 — maintenance window → full-screen maintenance screen (portal band)
          const data = (await res.json().catch(() => null)) as { maintenance?: { until: string | null; note: string | null } } | null
          if (data?.maintenance) {
            setMaint(data.maintenance)
            return
          }
          saveSession(null)
          setUser(null)
          router.replace('/login')
        } else {
          saveSession(null)
          setUser(null)
          router.replace('/login')
        }
      } catch { /* offline — localStorage session chalne do */ }
    })()
    return () => { alive = false }
  }, [mounted])

  // Task 24: doosre tab mein login/logout ho jaye to YE purana tab stale session ke
  // saath reh jata tha — phir us tab se banayi cheez galat distributor ke account mein
  // chali jati thi. storage event sirf DOOSRE tabs mein fire hota hai, isi liye
  // yahan reload karwa dete hain take session hamesha fresh rahe.
  useEffect(() => {
    function onStorage(e: StorageEvent) {
      if (e.key !== 'dms_session') return
      window.location.reload()
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  // Task 22: activeView role ke hisab se allowed nahi to allowed view par redirect
  // Task 49/31: 'purchase-entry' aur 'orders-new' NAV mein nahi (full-page forms hain) —
  // DISTRIBUTOR ke liye allowed list mein manually add.
  // Task 65: redirect ab router.replace se (URL bhi sahi rehta hai).
  const allowedViews = useMemo(() => {
    if (!user) return []
    const base = NAV.filter((n) => n.roles.includes(user.role)).map((n) => n.key)
    return user.role === 'DISTRIBUTOR' ? [...base, 'purchase-entry', 'orders-new'] : base
  }, [user])
  useEffect(() => {
    if (user && allowedViews.length > 0 && (activeView === null || !allowedViews.includes(activeView))) {
      const home = VIEW_PATH[allowedViews[0] as NavKey] ?? '/'
      queueMicrotask(() => router.replace(home))
    }
  }, [user, allowedViews, activeView, router])

  // Task 65: user gayab (logout / stale session) → /login?next=<current section>.
  // RENDER ke andar router.replace forbidden tha (React setState-in-render error) —
  // is liye effect mein. Middleware normally pehle hi /login par bhej chuka hota hai —
  // ye belt & braces hai (next param se re-login par wapas isi section par).
  useEffect(() => {
    if (mounted && !user) {
      const next = encodeURIComponent(window.location.pathname)
      router.replace(`/login?next=${next}`)
    }
  }, [mounted, user, router])

  async function doLogout() {
    try { await fetch('/api/auth/logout', { method: 'POST' }) } catch {}
    saveSession(null)
    setUser(null)
    router.replace('/login')
  }

  // QuickNav ke liye flat item list (sirf current user ke allowed sections)
  const quickItems = useMemo(() => {
    if (!user) return []
    return NAV.filter((n) => n.roles.includes(user.role)).map((n) => ({
      key: n.key, label: n.label, group: n.group, desc: n.desc ?? '', icon: n.icon,
    }))
  }, [user])

  if (!mounted) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="h-10 w-10 rounded-full border-4 border-emerald-600 border-t-transparent animate-spin" />
      </div>
    )
  }

  // Task 127 — maintenance window: distributor/salesman ka portal band, friendly screen.
  // MEGA_ADMIN ko ye screen KABHI nahi milti (gate usay pass karta hai).
  if (maint) {
    return <MaintenanceScreen until={maint.until} note={maint.note} />
  }

  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="h-10 w-10 rounded-full border-4 border-emerald-600 border-t-transparent animate-spin" />
      </div>
    )
  }
  if (user.role === 'SALESMAN') return <SalesmanApp />

  const nav = NAV.filter((n) => n.roles.includes(user.role))
  const modules: NavModule[] = MODULES
    .map((m) => ({ ...m, items: nav.filter((n) => n.group === m.name) }))
    .filter((m) => m.items.length > 0)
  const activeModule = modules.find((m) => m.items.some((i) => i.key === highlightView)) ?? modules[0]
  const activeItem = nav.find((n) => n.key === activeView) ?? null
  const initials = user.name.split(' ').map((w) => w[0]).slice(0, 2).join('')

  // Sidebar footer — user chip + logout (collapsed par sirf avatar + icon)
  function sidebarFooter(collapsedMode: boolean) {
    return (
      <div className={`shrink-0 border-t border-white/10 p-2.5 ${collapsedMode ? 'flex flex-col items-center gap-1' : 'flex items-center gap-2.5'}`}>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#2f56d6] to-[#6b98ee] text-[11px] font-bold text-white">
          {initials}
        </span>
        {!collapsedMode && (
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12.5px] font-semibold text-white">{user!.name}</span>
            <span className="block truncate text-[10px] font-medium text-emerald-400/90">{user!.role.replaceAll('_', ' ')}</span>
          </span>
        )}
        <button
          onClick={doLogout}
          title="Logout"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-red-500/10 hover:text-red-400"
        >
          <LogOut className="h-4 w-4" />
        </button>
      </div>
    )
  }

  return (
    <div className="h-screen overflow-hidden flex bg-[#eceef2]">
      {/* ============ DARK SIDEBAR (desktop ≥lg) — Task 90 SELVAR: floating navy panel,
          rounded 22px, inset top-highlight + deep shadow (demo.codeandchill.store/selvar jaisa) ============ */}
      <aside
        className={`df-sidebar relative hidden shrink-0 flex-col bg-[#10182b] transition-[width] duration-300 ease-[cubic-bezier(0.2,0.8,0.2,1)] max-lg:hidden lg:my-2.5 lg:ml-2.5 lg:flex lg:h-[calc(100%-1.25rem)] lg:rounded-[22px] lg:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_0_0_1px_rgba(16,24,43,0.9),0_24px_50px_-30px_rgba(10,14,24,0.75)] ${collapsed ? 'w-[72px]' : 'w-[264px]'}`}
      >
        {/* Task 73 — EDGE COLLAPSE PIN: sidebar ke border par floating toggle (Notion/
            Supabase style). User feedback tha ke collapse effect nazar nahi aata — ab
            sidebar khud apna collapse control barhta hai, chhupaya nahi gaya. */}
        <button
          type="button"
          onClick={toggleCollapsed}
          title={collapsed ? 'Sidebar barhayein (Ctrl+B)' : 'Sidebar collapse karein (Ctrl+B)'}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="absolute -right-3.5 top-4 z-30 hidden h-7 w-7 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-400 shadow-md transition-all hover:scale-110 hover:border-emerald-300 hover:text-emerald-600 dark:border-white/15 dark:bg-[#1d2740] dark:text-slate-300 dark:hover:border-emerald-400/50 dark:hover:text-[#8ea6ff] lg:flex"
        >
          {collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronLeft className="h-3.5 w-3.5" />}
        </button>
        <SidebarBrand collapsed={collapsed} />
        <nav aria-label="Main navigation" className="sidebar-scroll min-h-0 flex-1 overflow-y-auto px-2.5 pb-4">
          <SidebarNav modules={modules} activeKey={highlightView ?? ''} collapsed={collapsed} itemClick={guardNavClick} openGroups={openGroups} toggleGroup={toggleGroup} />
        </nav>
        {sidebarFooter(collapsed)}
      </aside>

      {/* ============ MOBILE DRAWER (<lg) ============ */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="df-overlay absolute inset-0 bg-slate-900/60 backdrop-blur-sm" onClick={() => setDrawerOpen(false)} />
          <aside className="df-sidebar df-drawer absolute left-0 top-0 flex h-full w-[280px] flex-col bg-[#10182b] shadow-2xl">
            <div className="relative">
              <SidebarBrand collapsed={false} />
              <button
                onClick={() => setDrawerOpen(false)}
                title="Band karein"
                className="absolute right-2.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav aria-label="Main navigation" className="sidebar-scroll min-h-0 flex-1 overflow-y-auto px-2.5 pb-4">
              <SidebarNav modules={modules} activeKey={highlightView ?? ''} collapsed={false} itemClick={drawerNavClick} openGroups={openGroups} toggleGroup={toggleGroup} />
            </nav>
            {sidebarFooter(false)}
          </aside>
        </div>
      )}

      {/* ============ RIGHT COLUMN — top strip + page ============ */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="z-20 flex h-12 shrink-0 items-center gap-2 border-b border-transparent bg-[#eceef2] px-3 sm:px-5">
          {/* Mobile hamburger */}
          <button
            onClick={() => setDrawerOpen(true)}
            title="Menu"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-100 lg:hidden"
          >
            <Menu className="h-5 w-5" />
          </button>
          {/* Desktop collapse toggle */}
          <button
            onClick={toggleCollapsed}
            title={collapsed ? 'Sidebar barhayein' : 'Sidebar chhota karein'}
            className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 lg:flex"
          >
            {collapsed ? <PanelLeftOpen className="h-4.5 w-4.5" /> : <PanelLeftClose className="h-4.5 w-4.5" />}
          </button>
          {/* Breadcrumb */}
          <nav className="flex min-w-0 items-center gap-1.5 text-[12.5px]">
            <Link
              href={VIEW_PATH[activeModule.items[0].key as NavKey]}
              onClick={guardNavClick(activeModule.items[0].key)}
              className="font-medium text-slate-500 transition-colors hover:text-emerald-700"
            >
              {activeModule.name}
            </Link>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-300" />
            <span className="truncate font-semibold text-slate-900">
              {activeItem?.label ?? (activeView === 'purchase-entry' ? 'Purchase Entry' : activeView === 'orders-new' ? 'New Order' : 'Dashboard')}
            </span>
          </nav>
          {/* Right — theme toggle + quick search + date */}
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <ThemeToggle />
            <button
              onClick={() => setQuickOpen(true)}
              className="hidden h-9 items-center gap-2 rounded-full border border-transparent bg-white px-3.5 text-slate-500 shadow-[0_1px_2px_rgba(21,28,46,0.04),0_12px_32px_-22px_rgba(21,28,46,0.28)] transition-all hover:text-slate-800 hover:shadow-[0_2px_8px_rgba(21,28,46,0.08),0_24px_60px_-18px_rgba(21,28,46,0.32)] sm:flex"
              title="Quick search (Ctrl+K)"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="text-[12.5px]">Search deals, shops, pages…</span>
              <kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-500">⌘K</kbd>
            </button>
            <button
              onClick={() => setQuickOpen(true)}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 sm:hidden"
              title="Search"
            >
              <Search className="h-4 w-4" />
            </button>
            <span className="hidden shrink-0 items-center gap-1.5 rounded-full border border-transparent bg-white px-3 py-1.5 text-[11.5px] font-medium text-slate-500 shadow-[0_1px_2px_rgba(21,28,46,0.04)] md:inline-flex">
              <Calendar className="h-3.5 w-3.5 text-slate-400" />
              {new Date().toLocaleDateString('en-PK', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
            </span>
          </div>
        </header>

        {/* ============ MAIN — page scroll nahi, har view apna internal layout manage karta hai ============ */}
        <main className="mx-auto w-full max-w-[1500px] flex-1 min-h-0 overflow-hidden px-3 py-3 sm:px-5">
          {children}
        </main>
      </div>

      {/* ⌘K QuickNav dialog */}
      <QuickNav open={quickOpen} onOpenChange={setQuickOpen} items={quickItems} onNavigate={quickNavigate} />
    </div>
  )
}
