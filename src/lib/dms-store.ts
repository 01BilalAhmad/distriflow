'use client'

import { create } from 'zustand'
import type { SessionUser } from '@/lib/dms-types'

export type ViewKey =
  | 'mega-accounts'
  | 'backup'
  | 'system'
  | 'dashboard'
  | 'orders'
  | 'orders-new'
  | 'unprocessed'
  | 'summaries'
  | 'settlement'
  | 'posted-summaries'
  | 'audit'
  | 'ledgers'
  | 'recovery'
  | 'inventory'
  | 'products'
  | 'companies'
  | 'purchase-entry'
  | 'outlets'
  | 'new-shops'
  | 'distributors'
  | 'visit-map'
  // Task 144 — map section ke 2 naye pages: sab shops ka map + aaj ki coverage
  | 'shops-map'
  | 'coverage'
  // Task 162 — booker sync activity board (kon market me hy — sync up/down times)
  | 'sync-activity'
  | 'field-force'
  | 'schemes'
  | 'returns'
  | 'reports'
  | 'reports-sales-profit'
  // Task 157 — Brand Wise Sale report apna view key (sidebar tile + URL)
  | 'reports-brand-sale'
  // Task 159 — Channel Wise Sale report apna view key
  | 'reports-channel-sale'
  | 'reports-sku-profit'
  | 'reports-zero-purchase'
  | 'reports-tax'
  | 'reports-recovery'
  | 'reports-credit'
  | 'reports-targets'
  | 'reports-stock'
  | 'reports-booker-perf'
  | 'reports-company-purchase'
  | 'reports-returns-claims'
  | 'reports-floor-stock'
  | 'reports-top-shops'
  | 'reports-day-book'
  | 'reports-aging'
  | 'reports-visits'
  | 'reports-fill-rate'
  | 'sales-app'
  | 'settings'

/**
 * Task 65 — activeView zustand se HATA diya. Har section ka apna URL route hai
 * (/, /orders, /products ...) — browser refresh par wahi section wapas milta hai
 * (dashboard redirect khatam). Cross-view "focus" states (focusSummaryId,
 * purchaseCompanyId) SPA memory mein hi rehte hain — route push ke sath set karke
 * jate hain, target view mount par consume karta hai.
 */
interface DMSState {
  user: SessionUser | null
  /** summary to auto-open / auto-select when switching views */
  focusSummaryId: string | null
  /** Task 49: purchase entry full page — kis company ki invoice book karni hai (null = free select) */
  purchaseCompanyId: string | null
  /** Task 67: purchase entry form mein adhoora data mojood hai — nav guard isko dekhta hai */
  purchaseDraftDirty: boolean
  /** Task 31: /orders/new full-page form ka adhoora draft — nav guard isko dekhta hai */
  orderDraftDirty: boolean
  /** Task 67: shop se order book karna — Outlets/Zero-Purchase par "Order Book" dabate hi
   * ye set hota hai, /orders mount par New Order dialog is outlet ke sath khulta hai */
  focusOrderOutletId: string | null
  setUser: (u: SessionUser | null) => void
  setFocusSummary: (id: string | null) => void
  setPurchaseCompanyId: (id: string | null) => void
  setPurchaseDraftDirty: (d: boolean) => void
  setOrderDraftDirty: (d: boolean) => void
  setFocusOrderOutlet: (id: string | null) => void
}

export const useDMS = create<DMSState>((set) => ({
  user: null,
  focusSummaryId: null,
  purchaseCompanyId: null,
  purchaseDraftDirty: false,
  orderDraftDirty: false,
  focusOrderOutletId: null,
  setUser: (u) => set({ user: u }),
  setFocusSummary: (id) => set({ focusSummaryId: id }),
  setPurchaseCompanyId: (id) => set({ purchaseCompanyId: id }),
  setPurchaseDraftDirty: (d) => set({ purchaseDraftDirty: d }),
  setOrderDraftDirty: (d) => set({ orderDraftDirty: d }),
  setFocusOrderOutlet: (id) => set({ focusOrderOutletId: id }),
}))

export function loadSession(): SessionUser | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = localStorage.getItem('dms_session')
    if (raw) return JSON.parse(raw) as SessionUser
  } catch {}
  return null
}

export function saveSession(u: SessionUser | null) {
  if (typeof window === 'undefined') return
  if (u) localStorage.setItem('dms_session', JSON.stringify(u))
  else localStorage.removeItem('dms_session')
}
