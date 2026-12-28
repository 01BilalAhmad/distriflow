import type { ViewKey } from '@/lib/dms-store'

/**
 * Task 65 — Har ViewKey ka apna URL route. Shell navigation in par router.push karta
 * hai; refresh par pathname se view wapas milta hai (dashboard redirect khatam).
 */
export const VIEW_PATH: Record<ViewKey, string> = {
  'mega-accounts': '/mega-accounts',
  backup: '/backup',
  system: '/system',
  dashboard: '/',
  orders: '/orders',
  // Task 31 — order booking apna poora page (dialog nahi)
  'orders-new': '/orders/new',
  unprocessed: '/unprocessed',
  summaries: '/summaries',
  settlement: '/settlement',
  // Task 33 — posted (settled) summaries apna poora page — settlement page sirf unsettled ka kaam
  'posted-summaries': '/posted-summaries',
  // Task 35 — audit log apna page (har activity ka record)
  audit: '/audit',
  ledgers: '/ledgers',
  recovery: '/recovery',
  inventory: '/inventory',
  products: '/products',
  companies: '/companies',
  'purchase-entry': '/purchase-entry',
  outlets: '/outlets',
  // Task 85 — booker-tagged new shops (admin approval)
  'new-shops': '/new-shops',
  distributors: '/distributors',
  'visit-map': '/visit-map',
  // Task 144 — Field Operations ke 2 naye map pages
  'shops-map': '/shops-map',
  coverage: '/coverage',
  // Task 162 — booker sync activity ka apna URL
  'sync-activity': '/sync-activity',
  'field-force': '/field-force',
  schemes: '/schemes',
  returns: '/returns',
  // Task 69 — Reports apna poora module: har report ka apna URL (bookmark/copy-link friendly)
  reports: '/reports',
  'reports-sales-profit': '/reports/sales-profit',
  // Task 157 — Brand Wise Sale report apna URL (/reports/brand-sale)
  'reports-brand-sale': '/reports/brand-sale',
  // Task 159 — Channel Wise Sale report apna URL (/reports/channel-sale)
  'reports-channel-sale': '/reports/channel-sale',
  'reports-sku-profit': '/reports/sku-profit',
  'reports-zero-purchase': '/reports/zero-purchase',
  'reports-tax': '/reports/tax',
  'reports-recovery': '/reports/recovery',
  'reports-credit': '/reports/credit',
  'reports-targets': '/reports/targets',
  'reports-stock': '/reports/stock',
  'reports-booker-perf': '/reports/booker-perf',
  'reports-company-purchase': '/reports/company-purchase',
  'reports-returns-claims': '/reports/returns-claims',
  // Task 30 — Damage & Expiry Floor report apna URL (Task 29 section ab discoverable tile bhi)
  'reports-floor-stock': '/reports/floor-stock',
  'reports-top-shops': '/reports/top-shops',
  // Task 131 — naye reports: Day Book / Aging / Visits / Fill Rate
  'reports-day-book': '/reports/day-book',
  'reports-aging': '/reports/aging',
  'reports-visits': '/reports/visits',
  'reports-fill-rate': '/reports/fill-rate',
  'sales-app': '/sales-app',
  // Task 78 — distributor apni profile (bill print ka naam/cell) + tax/GST settings
  settings: '/settings',
}

/** pathname → ViewKey (pehla segment; /reports/<tab> 2-segment special case).
 * Unknown ho to null — shell home par bhej dega. */
export function viewFromPath(pathname: string): ViewKey | null {
  if (!pathname || pathname === '/') return 'dashboard'
  const parts = pathname.replace(/^\/+/, '').split('/')
  const seg = '/' + parts[0]
  // Task 69: /reports/sales-profit jaisa 2-segment path pehle report sub-key se match karo
  if (seg === '/reports' && parts[1]) {
    const sub = ('reports-' + parts[1]) as ViewKey
    if (sub !== 'reports' && VIEW_PATH[sub]) return sub
  }
  // Task 31: /orders/new — full-page booking form apna view key (orders list se alag,
  // ta ke shell nav guard is page ka draft alag se protect kare)
  if (seg === '/orders' && parts[1] === 'new') return 'orders-new'
  for (const key of Object.keys(VIEW_PATH) as ViewKey[]) {
    const p = VIEW_PATH[key]
    if (p !== '/' && p === seg) return key
  }
  return null
}
