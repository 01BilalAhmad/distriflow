'use client'

// ============================================================
// Task 157 — BRAND WISE SALE REPORT tab
// User: "brand wise sale nikalny wali report bnao Jahan pr hm selective brands
// ko select kr k us ki report dykh skin us ki LPPC ECO BP Strick rate shops ka
// on locations ya reports to bna do full accurate ho"
//
// Task 158 — SKU SELECT (user: "brand main Sirf company aa rhi hy — CBL ke
// brands Gala, Tuc, Candi, Zeera; Cadbury ke CDM Rs.20/30/50/100/150 — ya
// products sku select krny ka option bhi chahiye"):
//   • SKU MULTI-SELECT — product picker (search: SKU + name + brand + company)
//   • SKU-WISE SUMMARY section — har SKU ka apna hisaab (Qty Ctn, Gross → TO →
//     Returns → NET, shops, strike rate, avg/shop)
//   • Brand + SKU dono select → intersection; sirf SKUs → wohi SKUs
//
//   • SELECTIVE BRANDS — multi-select chips (LPPC, ECO, BP... jo bhi catalog mein)
//   • STRIKE RATE — brand uthane wali shops ÷ total active shops (per brand %)
//   • SHOP LOCATIONS — shop-wise matrix: city + area/address + booker ke sath
//   • NET accuracy — gross → trade offer → approved returns → NET (sku-profit convention)
//   • Sale mode — Sab Orders (booked) ya Sirf Settled (delivered)
// ============================================================

import { useState } from 'react'
import { Tags, Package, ChevronDown, Check, X, Search } from 'lucide-react'
import { useDMS } from '@/lib/dms-store'
import { api } from '@/lib/dms-api'
import {
  FilterBar, useRangeFilter, KpiRow, DataTable, SectionCard, ExportButtons,
  useReportGate, ReportEmptyGate, useFilterOptions, rangeLabel, type Col, type Option, type SkuOption,
} from './reports-kit'

interface BrandRow extends Record<string, unknown> {
  id: string; name: string; skuCount: number; qtyCtn: number; gross: number
  tradeOffer: number; returns: number; net: number; shopsBought: number
  strikeRate: number; avgPerShop: number; sharePct: number
}
interface SkuRow extends Record<string, unknown> {
  id: string; sku: string; name: string; brand: string; company: string
  qtyCtn: number; gross: number; tradeOffer: number; returns: number; net: number
  shopsBought: number; strikeRate: number; avgPerShop: number
}
interface ShopRow extends Record<string, unknown> {
  outletId: string; shop: string; code: string; city: string; address: string; booker: string
  vals: Record<string, number>; others: number; total: number; brandsBought: number
}
interface Resp extends Record<string, unknown> {
  statusMode: 'ALL' | 'SETTLED'
  summary: { totalActiveShops: number; brandsInScope: number; skusInScope: number; netSale: number; returnTotal: number; shopsServed: number; overallStrike: number; avgSalePerShop: number }
  brandRows: BrandRow[]
  skuRows: SkuRow[]
  matrixBrands: { id: string; name: string }[]
  matrixHasOthers: boolean
  shopRows: ShopRow[]
}

function fmt0(n: number): string {
  return Math.round(n).toLocaleString('en-PK')
}

// ---------------- Brand Multi-Select (Task 157) ----------------
function BrandMultiSelect(props: { brands: Option[]; value: string[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const list = props.brands.filter((b) => b.label.toLowerCase().includes(q.toLowerCase()))
  const toggle = (id: string) => {
    props.onChange(props.value.includes(id) ? props.value.filter((x) => x !== id) : [...props.value, id])
  }
  const label = props.value.length === 0
    ? 'Sab Brands'
    : props.value.length <= 2
      ? props.brands.filter((b) => props.value.includes(b.id)).map((b) => b.label).join(', ')
      : `${props.value.length} brands selected`
  return (
    <div className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className={`flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
          props.value.length > 0 ? 'border-emerald-400 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-300'
        }`}
        title="Selective brands choose karein — khali = sab brands"
      >
        <Tags className="h-3.5 w-3.5" /> {label} <ChevronDown className="h-3.5 w-3.5 opacity-60" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute left-0 top-10 z-50 w-72 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
            <div className="relative mb-1.5">
              <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Brand search..." className="h-8 w-full rounded-lg border border-slate-200 pl-7 pr-2 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30" />
            </div>
            <div className="max-h-56 overflow-auto">
              {list.length === 0 && <p className="px-2 py-3 text-center text-xs text-slate-400">Koi brand nahi mila</p>}
              {list.map((b) => {
                const on = props.value.includes(b.id)
                return (
                  <button key={b.id} onClick={() => toggle(b.id)} className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${on ? 'bg-emerald-50 text-emerald-800' : 'text-slate-700 hover:bg-slate-50'}`}>
                    <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${on ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-300 bg-white'}`}>
                      {on && <Check className="h-3 w-3" />}
                    </span>
                    <span className="truncate font-medium">{b.label}</span>
                  </button>
                )
              })}
            </div>
            <div className="mt-1.5 flex items-center justify-between border-t border-slate-100 pt-1.5">
              <button onClick={() => props.onChange(props.brands.map((b) => b.id))} className="rounded-lg px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-50">Sab Select</button>
              <button onClick={() => props.onChange([])} className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-slate-500 hover:bg-slate-100"><X className="h-3 w-3" /> Clear</button>
            </div>
            <p className="mt-1 px-1 text-[10px] leading-snug text-slate-400">Kuch select na ho to <b>Sab Brands</b> count hoti hain</p>
          </div>
        </>
      )}
    </div>
  )
}

// ---------------- SKU Multi-Select (Task 158) ----------------
function SkuMultiSelect(props: { skus: SkuOption[]; value: string[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const needle = q.toLowerCase().trim()
  const list = needle === '' ? props.skus : props.skus.filter((s) =>
    `${s.sku} ${s.name} ${s.brand} ${s.company}`.toLowerCase().includes(needle)
  )
  const toggle = (id: string) => {
    props.onChange(props.value.includes(id) ? props.value.filter((x) => x !== id) : [...props.value, id])
  }
  const selNames = props.skus.filter((s) => props.value.includes(s.id)).map((s) => s.sku)
  const label = props.value.length === 0
    ? 'Sab SKUs'
    : props.value.length <= 2
      ? selNames.join(', ')
      : `${props.value.length} SKUs selected`
  return (
    <div className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className={`flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
          props.value.length > 0 ? 'border-blue-400 bg-blue-50 text-blue-700' : 'border-slate-200 bg-white text-slate-700 hover:border-blue-300'
        }`}
        title="Selective SKUs (products) choose karein — khali = sab SKUs"
      >
        <Package className="h-3.5 w-3.5" /> {label} <ChevronDown className="h-3.5 w-3.5 opacity-60" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute left-0 top-10 z-50 w-80 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
            <div className="relative mb-1.5">
              <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="SKU / naam / brand / company search..." className="h-8 w-full rounded-lg border border-slate-200 pl-7 pr-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/30" />
            </div>
            <div className="max-h-64 overflow-auto">
              {list.length === 0 && <p className="px-2 py-3 text-center text-xs text-slate-400">Koi SKU nahi mila</p>}
              {list.map((s) => {
                const on = props.value.includes(s.id)
                return (
                  <button key={s.id} onClick={() => toggle(s.id)} className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${on ? 'bg-blue-50 text-blue-900' : 'text-slate-700 hover:bg-slate-50'}`}>
                    <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${on ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-300 bg-white'}`}>
                      {on && <Check className="h-3 w-3" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate font-medium">{s.name}</span>
                        <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-500">{s.sku}</span>
                        {s.inactive && <span className="shrink-0 rounded bg-amber-50 px-1 py-0.5 text-[10px] font-semibold text-amber-700">inactive</span>}
                      </span>
                      <span className="block truncate text-[10px] text-slate-400">{[s.brand, s.company].filter(Boolean).join(' • ') || '—'}</span>
                    </span>
                  </button>
                )
              })}
            </div>
            <div className="mt-1.5 flex items-center justify-between border-t border-slate-100 pt-1.5">
              <button onClick={() => props.onChange(props.skus.map((s) => s.id))} className="rounded-lg px-2 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-50">Sab Select</button>
              <button onClick={() => props.onChange([])} className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-slate-500 hover:bg-slate-100"><X className="h-3 w-3" /> Clear</button>
            </div>
            <p className="mt-1 px-1 text-[10px] leading-snug text-slate-400">SKU select karein (CDM Rs.20, Tuc, Gala...) — kuch select na ho to <b>Sab SKUs</b> count hoti hain</p>
          </div>
        </>
      )}
    </div>
  )
}

export function BrandSaleTab() {
  const { user } = useDMS()
  const { range, setRange, preset, setPreset } = useRangeFilter()
  const [city, setCity] = useState('')
  const [brandIds, setBrandIds] = useState<string[]>([])
  const [skuIds, setSkuIds] = useState<string[]>([]) // Task 158
  const [statusMode, setStatusMode] = useState<'ALL' | 'SETTLED'>('ALL')
  const fopts = useFilterOptions(user?.id)

  const gate = useReportGate<Resp>({
    fetcher: async () => {
      const params = new URLSearchParams({ userId: user!.id, from: range.from, to: range.to, status: statusMode })
      if (city) params.set('city', city)
      if (brandIds.length > 0) params.set('brands', brandIds.join(','))
      if (skuIds.length > 0) params.set('skus', skuIds.join(',')) // Task 158
      return api<Resp>(`/api/reports/brand-sale?${params.toString()}`)
    },
    filtersKey: `${range.from}|${range.to}|${city}|${statusMode}|${[...brandIds].sort().join(',')}|${[...skuIds].sort().join(',')}`,
  })
  const { data, loading } = gate

  const statusLabel = statusMode === 'SETTLED' ? 'Sirf Settled (delivered) bills' : 'Sab Orders (booked sale)'

  // ---- brand summary cols ----
  const brandCols: Col<BrandRow>[] = [
    { key: 'name', label: 'Brand', render: (r) => <span className="font-semibold text-slate-800">{r.name}</span> },
    { key: 'skuCount', label: 'SKUs', align: 'right', total: true },
    { key: 'qtyCtn', label: 'Qty (Ctn)', align: 'right', total: true },
    { key: 'gross', label: 'Gross (Rs)', align: 'right', money: true, total: true },
    { key: 'tradeOffer', label: 'Trade Offer (Rs)', align: 'right', money: true, total: true },
    { key: 'returns', label: 'Returns (Rs)', align: 'right', money: true, total: true },
    { key: 'net', label: 'NET Sale (Rs)', align: 'right', money: true, total: true, cls: 'font-semibold text-emerald-700' },
    { key: 'shopsBought', label: 'Shops', align: 'right', total: true },
    { key: 'strikeRate', label: 'Strike Rate %', align: 'right', render: (r) => (
      <span className={`font-bold ${r.strikeRate >= 50 ? 'text-emerald-600' : r.strikeRate >= 20 ? 'text-amber-600' : 'text-red-500'}`}>{r.strikeRate.toFixed(1)}%</span>
    ) },
    { key: 'avgPerShop', label: 'Avg / Shop (Rs)', align: 'right', money: true },
    { key: 'sharePct', label: 'Share %', align: 'right', render: (r) => `${r.sharePct.toFixed(1)}%` },
  ]

  // ---- SKU-wise cols (Task 158) ----
  const skuCols: Col<SkuRow>[] = [
    { key: 'name', label: 'SKU (Product)', render: (r) => (
      <span>
        <span className="flex items-center gap-1.5">
          <span className="font-semibold text-slate-800">{r.name}</span>
          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-500">{r.sku}</span>
        </span>
        <span className="block text-[10px] text-slate-400">{[r.brand, r.company].filter(Boolean).join(' • ') || '—'}</span>
      </span>
    ) },
    { key: 'qtyCtn', label: 'Qty (Ctn)', align: 'right', total: true },
    { key: 'gross', label: 'Gross (Rs)', align: 'right', money: true, total: true },
    { key: 'tradeOffer', label: 'Trade Offer (Rs)', align: 'right', money: true, total: true },
    { key: 'returns', label: 'Returns (Rs)', align: 'right', money: true, total: true },
    { key: 'net', label: 'NET Sale (Rs)', align: 'right', money: true, total: true, cls: 'font-semibold text-emerald-700' },
    { key: 'shopsBought', label: 'Shops', align: 'right', total: true },
    { key: 'strikeRate', label: 'Strike Rate %', align: 'right', render: (r) => (
      <span className={`font-bold ${r.strikeRate >= 50 ? 'text-emerald-600' : r.strikeRate >= 20 ? 'text-amber-600' : 'text-red-500'}`}>{r.strikeRate.toFixed(1)}%</span>
    ) },
    { key: 'avgPerShop', label: 'Avg / Shop (Rs)', align: 'right', money: true },
  ]

  // ---- shop matrix cols (per selected brand columns) ----
  const mBrands = data?.matrixBrands ?? []
  const scopeCount = data?.brandRows.length ?? 0
  // DataTable totals row ko r[key] par sum karta hai — matrix vals flatten kar do
  const shopDisplayRows: ShopRow[] = (data?.shopRows ?? []).map((r) => ({
    ...r,
    ...Object.fromEntries(mBrands.map((b) => [`b_${b.id}`, r.vals[b.id] ?? 0])),
  }))
  const shopCols: Col<ShopRow>[] = [
    { key: 'shop', label: 'Shop', render: (r) => (
      <span>
        <span className="font-semibold text-slate-800">{r.shop}</span>
        <span className="ml-1.5 text-[10px] text-slate-400">{r.code}</span>
      </span>
    ) },
    { key: 'city', label: 'City' },
    { key: 'address', label: 'Area / Location', render: (r) => (
      <span className="block max-w-[170px] truncate text-slate-500" title={r.address || '—'}>{r.address || '—'}</span>
    ) },
    { key: 'booker', label: 'Booker' },
    ...mBrands.map((b) => ({
      key: `b_${b.id}`,
      label: b.name,
      align: 'right' as const,
      money: true,
      total: true as const,
    })),
    ...(data?.matrixHasOthers ? [{ key: 'others', label: 'Doosre Brands', align: 'right' as const, money: true, total: true as const }] : []),
    { key: 'total', label: 'Total (Rs)', align: 'right', money: true, total: true, cls: 'font-semibold' },
    { key: 'brandsBought', label: 'Brands', align: 'center', render: (r) => (
      <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold ${r.brandsBought === scopeCount && scopeCount > 0 ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-600 border border-slate-200'}`}>
        {r.brandsBought}/{scopeCount}
      </span>
    ) },
  ]

  // ---- export rows ----
  const brandExportCols = brandCols.map((c) => ({ label: c.label, align: c.align, money: c.money }))
  const brandExportRows = (data?.brandRows ?? []).map((r) => [r.name, r.skuCount, r.qtyCtn, r.gross, r.tradeOffer, r.returns, r.net, r.shopsBought, `${r.strikeRate.toFixed(1)}%`, r.avgPerShop, `${r.sharePct.toFixed(1)}%`])
  const brandTotals = ['TOTAL', (data?.brandRows ?? []).reduce((t, r) => t + r.skuCount, 0), (data?.brandRows ?? []).reduce((t, r) => t + r.qtyCtn, 0), (data?.brandRows ?? []).reduce((t, r) => t + r.gross, 0), (data?.brandRows ?? []).reduce((t, r) => t + r.tradeOffer, 0), (data?.brandRows ?? []).reduce((t, r) => t + r.returns, 0), data?.summary.netSale ?? 0, '', `${data?.summary.overallStrike ?? 0}%`, '', '100%']

  const skuExportCols = [{ label: 'SKU (Product)' }, { label: 'SKU Code' }, { label: 'Brand' }, { label: 'Company' }, ...skuCols.slice(1).map((c) => ({ label: c.label, align: c.align, money: c.money }))]
  const skuExportRows = (data?.skuRows ?? []).map((r) => [r.name, r.sku, r.brand, r.company, r.qtyCtn, r.gross, r.tradeOffer, r.returns, r.net, r.shopsBought, `${r.strikeRate.toFixed(1)}%`, r.avgPerShop])
  const skuTotals = ['TOTAL', '', '', '', (data?.skuRows ?? []).reduce((t, r) => t + r.qtyCtn, 0), (data?.skuRows ?? []).reduce((t, r) => t + r.gross, 0), (data?.skuRows ?? []).reduce((t, r) => t + r.tradeOffer, 0), (data?.skuRows ?? []).reduce((t, r) => t + r.returns, 0), data?.summary.netSale ?? 0, '', `${data?.summary.overallStrike ?? 0}%`, '']

  const shopExportCols = shopCols.map((c) => ({ label: c.label, align: c.align, money: c.money }))
  const shopExportRows = (data?.shopRows ?? []).map((r) => [
    r.shop, r.code, r.city, r.address || '—', r.booker,
    ...mBrands.map((b) => r.vals[b.id] ?? 0),
    ...(data?.matrixHasOthers ? [r.others] : []),
    r.total, `${r.brandsBought}/${scopeCount}`,
  ])
  const shopTotals = ['TOTAL', '', '', '', '',
    ...mBrands.map((b) => (data?.shopRows ?? []).reduce((t, r) => t + (r.vals[b.id] ?? 0), 0)),
    ...(data?.matrixHasOthers ? [(data?.shopRows ?? []).reduce((t, r) => t + r.others, 0)] : []),
    (data?.shopRows ?? []).reduce((t, r) => t + r.total, 0),
    '']

  const subtitle = `${brandIds.length === 0 ? 'Sab Brands' : `${brandIds.length} selected brands`} • ${skuIds.length === 0 ? 'Sab SKUs' : `${skuIds.length} selected SKUs`} • ${statusLabel}${city ? ` • City: ${city}` : ''}`

  return (
    <div className="space-y-3">
      <FilterBar
        range={range} setRange={setRange} preset={preset} setPreset={setPreset}
        city={city} setCity={setCity} cities={fopts.cities}
        extra={(
          <div className="flex flex-wrap items-center gap-2">
            <BrandMultiSelect brands={fopts.brands ?? []} value={brandIds} onChange={setBrandIds} />
            <SkuMultiSelect skus={fopts.skus ?? []} value={skuIds} onChange={setSkuIds} />
            <select value={statusMode} onChange={(e) => setStatusMode(e.target.value as 'ALL' | 'SETTLED')} className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/30" title="Sale definition">
              <option value="ALL">Sab Orders (booked sale)</option>
              <option value="SETTLED">Sirf Settled (delivered)</option>
            </select>
          </div>
        )}
        onRefresh={gate.load} loading={loading} armed={gate.armed} stale={gate.stale}
      />
      {!gate.armed ? (
        <ReportEmptyGate
          icon={Tags}
          title="Brand Wise Sale Report"
          desc="Selective brands + SKUs ki sale — strike rate (kitne shops ne brand uthaya), SKU-wise detail (CDM Rs.20, Tuc, Gala...), shop-wise matrix locations ke sath, NET sale (trade offer + returns minus). LPPC, ECO, BP... jo brands catalog mein hain sab select kar sakte hain."
          steps={[
            'Date range select karein — preset ya custom',
            'Brands select karein (multi) — ya khali chhorein = Sab Brands',
            'SKUs (products) select karein — search se CDM, Tuc, Gala dhoondein; khali = Sab SKUs',
            'Sale mode chunein — Sab Orders ya Sirf Settled (delivered)',
            "'Report Load Karein' dabayen — brand summary + SKU detail + shop matrix load honge",
          ]}
          onLoad={gate.load}
          loading={loading}
        />
      ) : (
      <>
      {data && (
        <KpiRow
          items={[
            { label: 'NET Sale (selected scope)', value: `Rs ${fmt0(data.summary.netSale)}`, sub: `${data.summary.brandsInScope} brands • ${data.summary.skusInScope} SKUs bikne • ${statusLabel}`, tone: 'emerald' },
            { label: 'Overall Strike Rate', value: `${data.summary.overallStrike.toFixed(1)}%`, sub: `${data.summary.shopsServed}/${data.summary.totalActiveShops} active shops ne uthaya`, tone: 'blue' },
            { label: 'Avg Sale / Shop', value: `Rs ${fmt0(data.summary.avgSalePerShop)}`, sub: 'jo shop ne uthaya uski average', tone: 'amber' },
            { label: 'Approved Returns', value: `Rs ${fmt0(data.summary.returnTotal)}`, sub: 'NET sale se minus (accurate)', tone: 'red' },
          ]}
        />
      )}

      <SectionCard
        title="Brand Summary (strike rate ke sath)"
        right={
          <ExportButtons
            opts={{
              title: 'Brand Wise Sale Report',
              subtitle,
              distributor: user?.profile?.businessName ?? '—',
              period: rangeLabel(range),
              filename: `brand-sale-${range.from}_${range.to}`,
              landscape: true,
              footerNote: 'Strike Rate = jis brand ko period mein jitne active shops ne uthaya ÷ total active shops. NET Sale = Gross − Trade Offer − Approved Returns. SKU-wise section har product ka detail deta hai; shop matrix mein har shop ki location (city + area) mojood hai.',
              sections: [
                { heading: 'Brand Summary', cols: brandExportCols, rows: brandExportRows, totalsRow: brandTotals },
                { heading: 'SKU-wise Sale (Products Detail)', cols: skuExportCols, rows: skuExportRows, totalsRow: skuTotals },
                { heading: 'Shop-wise Sale (Locations ke sath)', cols: shopExportCols, rows: shopExportRows, totalsRow: shopTotals },
              ],
            }}
          />
        }
      >
        <DataTable cols={brandCols} rows={data?.brandRows ?? []} empty="Is period mein selected brands ki koi sale nahi — filter ya date badal kar Refresh karein" />
      </SectionCard>

      <SectionCard title={`SKU-wise Sale — Products Detail (${(data?.skuRows ?? []).length} SKUs)`}>
        <DataTable cols={skuCols} rows={data?.skuRows ?? []} totals={true} empty="Is period mein selected SKUs ki koi sale nahi — SKU ya date badal kar Refresh karein" />
      </SectionCard>

      <SectionCard title={`Shop-wise Sale — Locations ke sath (${(data?.shopRows ?? []).length} shops)`}>
        <DataTable cols={shopCols} rows={shopDisplayRows} totals={true} empty="Koi shop ne selected brands nahi uthaye" />
      </SectionCard>

      <p className="text-[11px] text-slate-400">
        <b>Strike Rate</b> = brand uthane wali shops ÷ total active shops (100% = har shop ne uthaya). <b>NET Sale</b> = Gross − Trade Offer − Approved Returns (SKU Profit report jaisa NET).
        Brands + SKUs dono select ho to <b>intersection</b> hota hai (selected SKUs jo selected brands mein hain). Shop matrix mein sirf top 10 brands ke columns — baaqi brands &quot;Doosre Brands&quot; column mein; har brand ki poori tafseel upar Brand Summary, har SKU ki tafseel SKU-wise section mein.
      </p>
      </>
      )}
    </div>
  )
}
