'use client'

// ============================================================
// Task 66 — REPORTS & ANALYTICS — 11 REPORTS MODULE
// Pehle sirf ek basic analytics page tha — ab poora reports suite:
//   1. Overview (charts — pehle wala analytics)
//   2. Sales & Profit (product/booker/company breakdown, COGS, scheme claim)
//   2b. SKU Profit (Task 86 — har SKU: kitny ka aya, kitny ki sale, profit, margin %)
//   3. Zero Purchase (month-wise — har shop ko mahine 1 bill lazmi)
//   4. Tax (GST + WHT 236H filer/non-filer + FBR annex print)
//   5. Recovery (outstanding + collection history)
//   6. Targets (booker/brand vs achievement)
//   7. Stock (value + low + slow-moving + expiring)
//   8. Booker Performance (productivity + wasooli)
//   9. Company Purchases & Payables
//  10. Returns & Claims (loss control)
//  11. Top Shops (ABC Pareto)
// Har report: date range + booker/company filters, KPIs, detailed table,
// Excel (.xlsx) + PDF + CSV download aur print (distributor header ke sath).
// Task 69 — Reports ab APNA MODULE hai: har report ka apna URL (/reports/<tab>) —
// app-shell ke Reports tiles isi page ko URL ke sath kholte hain (pill row hata di).
// ============================================================

import { useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { useDMS } from '@/lib/dms-store'
import { api, fmtPKR, fmtNum } from '@/lib/dms-api'
import { isoDay } from './reports/reports-kit'
import { BarChart, Bar, LineChart, Line, PieChart, Pie, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts'
import {
  BarChart3, TrendingUp, Percent, ShoppingCart, Receipt, HandCoins, Target,
  Boxes, Users, Building2, Undo2, Store, Coins, BookLock, PackageX,
  NotebookPen, Hourglass, MapPinned, PackageCheck, Tags, Layers, ArrowUpRight, ArrowDownRight, Minus,
} from 'lucide-react'
import Link from 'next/link'
import { SalesProfitTab } from './reports/sales-profit-tab'
import { SkuProfitTab } from './reports/sku-profit-tab'
import { ZeroPurchaseTab } from './reports/zero-purchase-tab'
import { TaxTab } from './reports/tax-tab'
import { RecoveryTab } from './reports/recovery-tab'
import { CreditTab } from './reports/credit-tab'
import { TargetsTab } from './reports/targets-tab'
import { StockTab } from './reports/stock-tab'
import { BookerPerformanceTab } from './reports/booker-performance-tab'
import { CompanyPurchaseTab } from './reports/company-purchase-tab'
import { ReturnsClaimsTab } from './reports/returns-claims-tab'
import { FloorStockTab } from './reports/floor-stock-tab'
import { TopShopsTab } from './reports/top-shops-tab'
import { DayBookTab } from './reports/day-book-tab'
import { AgingTab } from './reports/aging-tab'
import { VisitsTab } from './reports/visits-tab'
import { FillRateTab } from './reports/fill-rate-tab'
import { BrandSaleTab } from './reports/brand-sale-tab'
import { ChannelSaleTab } from './reports/channel-sale-tab'

const COLORS = ['#059669', '#10b981', '#34d399', '#6ee7b7', '#f59e0b', '#a7f3d0']

const TABS = [
  { key: 'overview', label: 'Overview', icon: BarChart3 },
  { key: 'sales-profit', label: 'Sales & Profit', icon: TrendingUp },
  { key: 'brand-sale', label: 'Brand Wise Sale', icon: Tags }, // Task 157
  { key: 'channel-sale', label: 'Channel Wise Sale', icon: Layers }, // Task 159
  { key: 'sku-profit', label: 'SKU Profit', icon: Coins },
  { key: 'zero-purchase', label: 'Zero Purchase', icon: ShoppingCart },
  { key: 'tax', label: 'Tax (GST/WHT)', icon: Receipt },
  { key: 'recovery', label: 'Recovery', icon: HandCoins },
  { key: 'credit', label: 'Credit Book', icon: BookLock },
  { key: 'targets', label: 'Targets', icon: Target },
  { key: 'stock', label: 'Stock', icon: Boxes },
  { key: 'booker-perf', label: 'Booker Perf', icon: Users },
  { key: 'company-purchase', label: 'Purchases', icon: Building2 },
  { key: 'returns-claims', label: 'Returns', icon: Undo2 },
  { key: 'floor-stock', label: 'Damage & Expiry Floor', icon: PackageX }, // Task 30
  { key: 'top-shops', label: 'Top Shops', icon: Store },
  { key: 'day-book', label: 'Day Book', icon: NotebookPen }, // Task 131
  { key: 'aging', label: 'Aging 30/60/90', icon: Hourglass }, // Task 131
  { key: 'visits', label: 'Visit Compliance', icon: MapPinned }, // Task 131
  { key: 'fill-rate', label: 'Fill Rate', icon: PackageCheck }, // Task 131
] as const

type TabKey = (typeof TABS)[number]['key']

const TAB_KEYS = new Set<string>(TABS.map((t) => t.key))

export function ReportsView({ tab: tabProp }: { tab?: string }) {
  // Task 69: tab URL se aata hai (/reports/<tab>) — unknown/gayab ho to Overview
  const tab: TabKey = tabProp && TAB_KEYS.has(tabProp) ? (tabProp as TabKey) : 'overview'
  const active = TABS.find((t) => t.key === tab)

  return (
    <div className="h-full flex flex-col gap-3">
      <div className="shrink-0">
        <h2 className="text-xl font-bold text-slate-900">Reports &amp; Analytics</h2>
        <p className="text-sm text-slate-500">
          {active && active.key !== 'overview' ? (
            <>Business ka poora hisaab — <b className="text-emerald-700">{active.label}</b> report • Pehle filters set karein, phir &quot;Report Load Karein&quot; — sirf selected data load hoga (Excel, PDF, CSV, print sab mojood)</>
          ) : (
            'Business ka poora hisaab — 19 detailed reports • Har report filter-first hai: filters set karein, phir load karein'
          )}
        </p>
      </div>

      {/* Active report — internal scroll (report switcher ab shell ke Reports tiles se hota hai — har report ka apna URL) */}
      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        {tab === 'overview' && <OverviewTab />}
        {tab === 'sales-profit' && <SalesProfitTab />}
        {tab === 'brand-sale' && <BrandSaleTab />}
        {tab === 'channel-sale' && <ChannelSaleTab />}
        {tab === 'sku-profit' && <SkuProfitTab />}
        {tab === 'zero-purchase' && <ZeroPurchaseTab />}
        {tab === 'tax' && <TaxTab />}
        {tab === 'recovery' && <RecoveryTab />}
        {tab === 'credit' && <CreditTab />}
        {tab === 'targets' && <TargetsTab />}
        {tab === 'stock' && <StockTab />}
        {tab === 'booker-perf' && <BookerPerformanceTab />}
        {tab === 'company-purchase' && <CompanyPurchaseTab />}
        {tab === 'returns-claims' && <ReturnsClaimsTab />}
        {tab === 'floor-stock' && <FloorStockTab />}
        {tab === 'top-shops' && <TopShopsTab />}
        {tab === 'day-book' && <DayBookTab />}
        {tab === 'aging' && <AgingTab />}
        {tab === 'visits' && <VisitsTab />}
        {tab === 'fill-rate' && <FillRateTab />}
      </div>
    </div>
  )
}

// ============================================================
// OVERVIEW TAB — analytics dashboard (charts)
// Task 131 — date presets (6m / month / 30d / 7d), MoM comparison cards
// (is mahine vs pichla mahine % delta) + naye reports ke quick links.
// ============================================================
interface ReportsData {
  summary: { totalSales: number; totalDiscount: number; totalOrders: number; avgOrderValue: number }
  monthlyTrend: { month: string; sales: number }[]
  channelBreakdown: { channel: string; value: number }[]
  topOutlets: { name: string; value: number }[]
  brandPerf: { name: string; value: number }[]
  cityPerf: { city: string; value: number }[]
  mom: {
    thisMonth: { sales: number; orders: number }
    lastMonth: { sales: number; orders: number }
    salesDeltaPct: number | null
    ordersDeltaPct: number | null
  }
}

type OvPreset = '6m' | 'thisMonth' | 'lastMonth' | '30d' | '7d'
const OV_PRESETS: { key: OvPreset; label: string }[] = [
  { key: '6m', label: '6 Mahine' },
  { key: 'thisMonth', label: 'Is Month' },
  { key: 'lastMonth', label: 'Pichla Month' },
  { key: '30d', label: '30 Din' },
  { key: '7d', label: '7 Din' },
]
function ovPresetFrom(p: OvPreset): string {
  const now = new Date()
  switch (p) {
    case '6m': { const d = new Date(now.getFullYear(), now.getMonth() - 5, 1); return isoDay(d) }
    case 'thisMonth': return isoDay(new Date(now.getFullYear(), now.getMonth(), 1))
    case 'lastMonth': return isoDay(new Date(now.getFullYear(), now.getMonth() - 1, 1))
    case '30d': { const d = new Date(now); d.setDate(d.getDate() - 29); return isoDay(d) }
    case '7d': { const d = new Date(now); d.setDate(d.getDate() - 6); return isoDay(d) }
  }
}

function DeltaBadge({ pct }: { pct: number | null }) {
  if (pct == null) return <span className="inline-flex items-center gap-0.5 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-500"><Minus className="h-3 w-3" /> naya</span>
  const up = pct >= 0
  return (
    <span className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-bold ${up ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>
      {up ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
      {Math.abs(pct)}%
    </span>
  )
}

const QUICK_LINKS: { href: string; label: string; desc: string }[] = [
  { href: '/reports/day-book', label: 'Day Book', desc: 'Roz ka cash hisaab' },
  { href: '/reports/brand-sale', label: 'Brand Wise Sale', desc: 'Brand sale + strike rate' }, // Task 157
  { href: '/reports/channel-sale', label: 'Channel Wise Sale', desc: 'Channel + booker performance' }, // Task 159
  { href: '/reports/aging', label: 'Aging 30/60/90', desc: 'Purana udhaar' },
  { href: '/reports/visits', label: 'Visit Compliance', desc: 'Plan vs actual' },
  { href: '/reports/fill-rate', label: 'Fill Rate', desc: 'Manga vs mila' },
  { href: '/reports/recovery', label: 'Recovery', desc: 'Wasooli report' },
  { href: '/reports/sales-profit', label: 'Sales & Profit', desc: 'Revenue analysis' },
]

function OverviewTab() {
  const user = useDMS((s) => s.user)
  const [data, setData] = useState<ReportsData | null>(null)
  const [loading, setLoading] = useState(true)
  const [preset, setPreset] = useState<OvPreset>('6m')

  useEffect(() => {
    if (!user) return
    let alive = true
    Promise.resolve().then(() => {
      if (!alive) return
      setLoading(true)
      return api<ReportsData>(`/api/reports?userId=${user.id}&from=${ovPresetFrom(preset)}`)
        .then((d) => { if (alive) setData(d) })
        .catch(() => {})
        .finally(() => { if (alive) setLoading(false) })
    })
    return () => { alive = false }
  }, [user, preset])

  if (loading || !data) return <div className="space-y-4"><Skeleton className="h-24 rounded-xl" /><div className="grid gap-4 lg:grid-cols-2">{[...Array(4)].map((_, i) => <Skeleton key={i} className="h-72 rounded-xl" />)}</div></div>

  const s = data.summary
  const m = data.mom
  const periodLabel = OV_PRESETS.find((p) => p.key === preset)?.label ?? ''
  const cards = [
    { t: `Total Sales (${periodLabel})`, v: fmtPKR(s.totalSales), i: TrendingUp },
    { t: 'Total Orders', v: fmtNum(s.totalOrders), i: ShoppingCart },
    { t: 'Scheme Discounts', v: fmtPKR(s.totalDiscount), i: Percent },
    { t: 'Avg Order Value', v: fmtPKR(s.avgOrderValue), i: Receipt },
  ]

  return (
    <div className="space-y-4">
      {/* Task 131 — date presets */}
      <div className="flex flex-wrap items-center gap-1.5">
        {OV_PRESETS.map((p) => (
          <button
            key={p.key}
            onClick={() => setPreset(p.key)}
            className={`rounded-lg px-3 py-1.5 text-[11px] font-semibold transition-colors ${
              preset === p.key ? 'bg-emerald-600 text-white shadow-sm' : 'bg-slate-100 text-slate-600 hover:bg-emerald-50 hover:text-emerald-700'
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* Task 131 — MoM comparison (is mahine vs pichla mahine) */}
      <div className="grid gap-4 sm:grid-cols-2">
        <Card className="border-emerald-200 bg-gradient-to-br from-emerald-50/60 to-white shadow-sm">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-slate-500">Is Mahine ki Sale</p>
                <p className="mt-1 text-xl font-bold text-slate-900">{fmtPKR(m.thisMonth.sales)}</p>
                <p className="mt-0.5 text-[11px] text-slate-400">Pichla mahina: {fmtPKR(m.lastMonth.sales)}</p>
              </div>
              <div className="text-right">
                <DeltaBadge pct={m.salesDeltaPct} />
                <p className="mt-1 text-[10px] text-slate-400">sale delta</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-blue-200 bg-gradient-to-br from-blue-50/60 to-white shadow-sm">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-slate-500">Is Mahine ke Orders</p>
                <p className="mt-1 text-xl font-bold text-slate-900">{fmtNum(m.thisMonth.orders)}</p>
                <p className="mt-0.5 text-[11px] text-slate-400">Pichla mahina: {fmtNum(m.lastMonth.orders)}</p>
              </div>
              <div className="text-right">
                <DeltaBadge pct={m.ordersDeltaPct} />
                <p className="mt-1 text-[10px] text-slate-400">orders delta</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((c) => (
          <Card key={c.t} className="border-slate-200 shadow-sm">
            <CardContent className="p-5">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs text-slate-500 font-medium">{c.t}</p>
                  <p className="text-xl font-bold text-slate-900 mt-1">{c.v}</p>
                </div>
                <c.i className="h-8 w-8 text-emerald-600 bg-emerald-100 rounded-lg p-1.5" />
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Task 131 — naye reports quick links */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {QUICK_LINKS.map((q) => (
          <Link
            key={q.href}
            href={q.href}
            className="group rounded-xl border border-slate-200 bg-white p-3 shadow-sm transition-colors hover:border-emerald-300 hover:bg-emerald-50/50"
          >
            <p className="text-xs font-bold text-slate-700 group-hover:text-emerald-700">{q.label}</p>
            <p className="mt-0.5 text-[10px] text-slate-400">{q.desc}</p>
          </Link>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="border-slate-200 shadow-sm">
          <CardHeader className="pb-2"><CardTitle className="text-base">Monthly Sales Trend</CardTitle></CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.monthlyTrend}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} tickFormatter={(v) => Math.round(Number(v)).toLocaleString('en-US')} />
                <Tooltip formatter={(v) => [fmtPKR(Number(v)), 'Sales']} contentStyle={{ borderRadius: 10, border: '1px solid #d1fae5' }} />
                <Line type="monotone" dataKey="sales" stroke="#059669" strokeWidth={2.5} dot={{ fill: '#059669', r: 4 }} />
              </LineChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card className="border-slate-200 shadow-sm">
          <CardHeader className="pb-2"><CardTitle className="text-base">Channel-wise Sales</CardTitle></CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={data.channelBreakdown} dataKey="value" nameKey="channel" outerRadius={90} label={(e: { channel?: string; percent?: number }) => `${e.channel} ${((e.percent ?? 0) * 100).toFixed(0)}%`} labelLine={false} fontSize={11}>
                  {data.channelBreakdown.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                </Pie>
                <Tooltip formatter={(v) => fmtPKR(Number(v))} contentStyle={{ borderRadius: 10, border: '1px solid #d1fae5' }} />
              </PieChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card className="border-slate-200 shadow-sm">
          <CardHeader className="pb-2"><CardTitle className="text-base">Top Outlets by Sales</CardTitle></CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.topOutlets} layout="vertical" margin={{ left: 20, right: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                <XAxis type="number" hide />
                <YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 10, fill: '#475569' }} tickLine={false} axisLine={false} />
                <Tooltip formatter={(v) => fmtPKR(Number(v))} contentStyle={{ borderRadius: 10, border: '1px solid #d1fae5', fontSize: 12 }} />
                <Bar dataKey="value" fill="#10b981" radius={[0, 6, 6, 0]} barSize={14} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card className="border-slate-200 shadow-sm">
          <CardHeader className="pb-2"><CardTitle className="text-base">Brand Performance</CardTitle></CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.brandPerf}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#64748b' }} tickLine={false} axisLine={false} />
                <YAxis tick={{ fontSize: 10, fill: '#64748b' }} tickLine={false} axisLine={false} tickFormatter={(v: number) => Math.round(v).toLocaleString('en-US')} />
                <Tooltip formatter={(v) => [fmtPKR(Number(v)), 'Sales']} contentStyle={{ borderRadius: 10, border: '1px solid #d1fae5' }} />
                <Bar dataKey="value" radius={[6, 6, 0, 0]} barSize={34}>
                  {data.brandPerf.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                </Bar>
                <Legend iconType="circle" wrapperStyle={{ fontSize: 11 }} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
