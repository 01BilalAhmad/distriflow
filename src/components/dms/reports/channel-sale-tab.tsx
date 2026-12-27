'use client'

// ============================================================
// Task 159 — CHANNEL WISE SALE REPORT tab
// User: "AK report aysi bhi bnao Jahan ya wali report aye or chennels wise bhi
// bnao jis main hm shop chennel select kr k usi specific category ki sales ko
// dykh skin jysy retail lmt wholesale etc" (+ screenshot booker performance table)
//
//   • CHANNEL MULTI-SELECT — shop channels (Task 92 categories: KIRYANA /
//     WHOLESALE / RETAIL / GENERAL...) select karein — khali = sab channels
//   • CHANNEL SUMMARY — har channel ka apna hisaab (strike rate ke sath)
//   • BOOKER PERFORMANCE (screenshot jaisa) — Prod Outlet %, Total Call, Prod
//     Call, %Prod Call, Drop Size, Qty (Ctn), SKU/Bill, per-channel Booking/
//     Execution + channel-wise contribution % badges
//   • SHOP-WISE DETAIL — selected channels ki shops locations + booker ke sath
//   • Booked (booked sale) vs Executed (delivered) dono — screenshot ke Booking/
//     Execution columns jaisa
// ============================================================

import { useState } from 'react'
import { Layers, ChevronDown, Check, X, Search } from 'lucide-react'
import { useDMS } from '@/lib/dms-store'
import { api } from '@/lib/dms-api'
import {
  FilterBar, useRangeFilter, KpiRow, DataTable, SectionCard, ExportButtons,
  useReportGate, ReportEmptyGate, useFilterOptions, rangeLabel, type Col,
} from './reports-kit'

interface ChannelRow extends Record<string, unknown> {
  name: string; activeShops: number; shopsBought: number; strikeRate: number
  bills: number; qtyCtn: number; booked: number; executed: number; execPct: number
  returns: number; net: number; avgPerShop: number; sharePct: number
}
interface BookerRow extends Record<string, unknown> {
  id: string; booker: string; prodOutletPct: number; calls: number; bills: number
  prodCallPct: number; dropSize: number; qtyCtn: number; skuPerBill: number
  vals: Record<string, { booked: number; executed: number }>
  others: { booked: number; executed: number }
  totalBooked: number; totalExecuted: number; execPct: number; contrib: string
}
interface ShopRow extends Record<string, unknown> {
  outletId: string; shop: string; code: string; city: string; address: string
  booker: string; channel: string; booked: number; executed: number; returns: number; net: number
}
interface Resp extends Record<string, unknown> {
  summary: { activeShops: number; shopsServed: number; strike: number; booked: number; executed: number; execPct: number; returns: number; net: number; bills: number; dropSize: number; skuPerBill: number }
  channelRows: ChannelRow[]
  matrixChannels: string[]
  matrixHasOthers: boolean
  bookerRows: BookerRow[]
  shopRows: ShopRow[]
}

function fmt0(n: number): string {
  return Math.round(n).toLocaleString('en-PK')
}

// ---------------- Channel Multi-Select (Task 159) ----------------
function ChannelMultiSelect(props: { channels: { id: string; label: string }[]; value: string[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const list = props.channels.filter((c) => c.label.toLowerCase().includes(q.toLowerCase()))
  const toggle = (id: string) => {
    props.onChange(props.value.includes(id) ? props.value.filter((x) => x !== id) : [...props.value, id])
  }
  const label = props.value.length === 0
    ? 'Sab Channels'
    : props.value.length <= 2
      ? props.channels.filter((c) => props.value.includes(c.id)).map((c) => c.label).join(', ')
      : `${props.value.length} channels selected`
  return (
    <div className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className={`flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
          props.value.length > 0 ? 'border-violet-400 bg-violet-50 text-violet-700' : 'border-slate-200 bg-white text-slate-700 hover:border-violet-300'
        }`}
        title="Shop channels choose karein (Retail, Wholesale...) — khali = sab channels"
      >
        <Layers className="h-3.5 w-3.5" /> {label} <ChevronDown className="h-3.5 w-3.5 opacity-60" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute left-0 top-10 z-50 w-72 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
            <div className="relative mb-1.5">
              <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Channel search..." className="h-8 w-full rounded-lg border border-slate-200 pl-7 pr-2 text-xs focus:outline-none focus:ring-2 focus:ring-violet-500/30" />
            </div>
            <div className="max-h-56 overflow-auto">
              {list.length === 0 && <p className="px-2 py-3 text-center text-xs text-slate-400">Koi channel nahi mila</p>}
              {list.map((c) => {
                const on = props.value.includes(c.id)
                return (
                  <button key={c.id} onClick={() => toggle(c.id)} className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${on ? 'bg-violet-50 text-violet-800' : 'text-slate-700 hover:bg-slate-50'}`}>
                    <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${on ? 'border-violet-600 bg-violet-600 text-white' : 'border-slate-300 bg-white'}`}>
                      {on && <Check className="h-3 w-3" />}
                    </span>
                    <span className="truncate font-medium">{c.label}</span>
                  </button>
                )
              })}
            </div>
            <div className="mt-1.5 flex items-center justify-between border-t border-slate-100 pt-1.5">
              <button onClick={() => props.onChange(props.channels.map((c) => c.id))} className="rounded-lg px-2 py-1 text-[11px] font-semibold text-violet-700 hover:bg-violet-50">Sab Select</button>
              <button onClick={() => props.onChange([])} className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-slate-500 hover:bg-slate-100"><X className="h-3 w-3" /> Clear</button>
            </div>
            <p className="mt-1 px-1 text-[10px] leading-snug text-slate-400">Channels Outlets page ke <b>Channel</b> se aate hain (Shop Categories)</p>
          </div>
        </>
      )}
    </div>
  )
}

export function ChannelSaleTab() {
  const { user } = useDMS()
  const { range, setRange, preset, setPreset } = useRangeFilter()
  const [city, setCity] = useState('')
  const [booker, setBooker] = useState('')
  const [channelNames, setChannelNames] = useState<string[]>([])
  const fopts = useFilterOptions(user?.id)

  const gate = useReportGate<Resp>({
    fetcher: async () => {
      const params = new URLSearchParams({ userId: user!.id, from: range.from, to: range.to })
      if (city) params.set('city', city)
      if (booker) params.set('bookerId', booker)
      if (channelNames.length > 0) params.set('channels', channelNames.map((c) => encodeURIComponent(c)).join(','))
      return api<Resp>(`/api/reports/channel-sale?${params.toString()}`)
    },
    filtersKey: `${range.from}|${range.to}|${city}|${booker}|${[...channelNames].sort().join(',')}`,
  })
  const { data, loading } = gate

  // ---- channel summary cols ----
  const channelCols: Col<ChannelRow>[] = [
    { key: 'name', label: 'Channel', render: (r) => (
      <span className="inline-flex items-center rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10px] font-bold text-violet-700">{r.name}</span>
    ) },
    { key: 'activeShops', label: 'Active Shops', align: 'right', total: true },
    { key: 'shopsBought', label: 'Shops ne Order Diya', align: 'right', total: true },
    { key: 'strikeRate', label: 'Strike Rate %', align: 'right', render: (r) => (
      <span className={`font-bold ${r.strikeRate >= 50 ? 'text-emerald-600' : r.strikeRate >= 20 ? 'text-amber-600' : 'text-red-500'}`}>{r.strikeRate.toFixed(1)}%</span>
    ) },
    { key: 'bills', label: 'Bills', align: 'right', total: true },
    { key: 'qtyCtn', label: 'Qty (Ctn)', align: 'right', total: true },
    { key: 'booked', label: 'Booked (Rs)', align: 'right', money: true, total: true },
    { key: 'executed', label: 'Executed (Rs)', align: 'right', money: true, total: true },
    { key: 'execPct', label: 'Exec %', align: 'right', render: (r) => `${r.execPct.toFixed(1)}%` },
    { key: 'returns', label: 'Returns (Rs)', align: 'right', money: true, total: true },
    { key: 'net', label: 'NET Sale (Rs)', align: 'right', money: true, total: true, cls: 'font-semibold text-emerald-700' },
    { key: 'avgPerShop', label: 'Avg / Shop (Rs)', align: 'right', money: true },
    { key: 'sharePct', label: 'Share %', align: 'right', render: (r) => `${r.sharePct.toFixed(1)}%` },
  ]

  // ---- booker performance cols (screenshot jaisa) ----
  const mChannels = data?.matrixChannels ?? []
  const bookerDisplayRows: BookerRow[] = (data?.bookerRows ?? []).map((r) => ({
    ...r,
    ...Object.fromEntries(mChannels.flatMap((ch) => [
      [`cb_${ch}`, r.vals[ch]?.booked ?? 0],
      [`ce_${ch}`, r.vals[ch]?.executed ?? 0],
    ])),
    othersBooked: r.others.booked,
    othersExecuted: r.others.executed,
  }))
  const bookerCols: Col<BookerRow>[] = [
    { key: 'booker', label: 'AppUser (Booker)', render: (r) => <span className="font-semibold text-slate-800">{r.booker}</span> },
    { key: 'prodOutletPct', label: '% Prod Outlet', align: 'right', render: (r) => `${r.prodOutletPct.toFixed(1)}%` },
    { key: 'calls', label: 'Total Call', align: 'right', total: true },
    { key: 'bills', label: 'Prod Call', align: 'right', total: true },
    { key: 'prodCallPct', label: '% Prod Call', align: 'right', render: (r) => (
      <span className={r.prodCallPct >= 50 ? 'font-bold text-emerald-600' : r.prodCallPct > 0 ? 'font-semibold text-amber-600' : 'text-slate-400'}>{r.prodCallPct.toFixed(1)}%</span>
    ) },
    { key: 'dropSize', label: 'Drop Size (Rs)', align: 'right', money: true },
    { key: 'qtyCtn', label: 'Qty (Ctn)', align: 'right', total: true },
    { key: 'skuPerBill', label: 'SKU / Bill', align: 'right' },
    ...mChannels.flatMap((ch) => [
      { key: `cb_${ch}`, label: `${ch} Booking`, align: 'right' as const, money: true, total: true as const },
      { key: `ce_${ch}`, label: `${ch} Exec`, align: 'right' as const, money: true, total: true as const },
    ]),
    ...(data?.matrixHasOthers ? [
      { key: 'othersBooked', label: 'Doosre Booking', align: 'right' as const, money: true, total: true as const },
      { key: 'othersExecuted', label: 'Doosre Exec', align: 'right' as const, money: true, total: true as const },
    ] : []),
    { key: 'totalBooked', label: 'Total Booking (Rs)', align: 'right', money: true, total: true, cls: 'font-semibold' },
    { key: 'totalExecuted', label: 'Total Execution (Rs)', align: 'right', money: true, total: true, cls: 'font-semibold' },
    { key: 'contrib', label: 'Channel wise Contribution', render: (r) => (
      <span className="block max-w-[190px] text-[10px] font-semibold text-slate-600" title={r.contrib}>{r.contrib || '—'}</span>
    ) },
  ]

  // ---- shop detail cols ----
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
    { key: 'channel', label: 'Channel', render: (r) => (
      <span className="inline-flex items-center rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10px] font-bold text-violet-700">{r.channel}</span>
    ) },
    { key: 'booked', label: 'Booked (Rs)', align: 'right', money: true, total: true },
    { key: 'executed', label: 'Executed (Rs)', align: 'right', money: true, total: true },
    { key: 'returns', label: 'Returns (Rs)', align: 'right', money: true, total: true },
    { key: 'net', label: 'NET (Rs)', align: 'right', money: true, total: true, cls: 'font-semibold text-emerald-700' },
  ]

  // ---- export rows ----
  const channelExportCols = channelCols.map((c) => ({ label: c.label, align: c.align, money: c.money }))
  const channelExportRows = (data?.channelRows ?? []).map((r) => [r.name, r.activeShops, r.shopsBought, `${r.strikeRate.toFixed(1)}%`, r.bills, r.qtyCtn, r.booked, r.executed, `${r.execPct.toFixed(1)}%`, r.returns, r.net, r.avgPerShop, `${r.sharePct.toFixed(1)}%`])
  const s = data?.summary
  const channelTotals = ['TOTAL', s?.activeShops ?? 0, s?.shopsServed ?? 0, `${s?.strike ?? 0}%`, s?.bills ?? 0, (data?.channelRows ?? []).reduce((t, r) => t + r.qtyCtn, 0), s?.booked ?? 0, s?.executed ?? 0, `${s?.execPct ?? 0}%`, s?.returns ?? 0, s?.net ?? 0, '', '100%']

  const bookerExportCols = bookerCols.map((c) => ({ label: c.label, align: c.align, money: c.money }))
  const bookerExportRows = (data?.bookerRows ?? []).map((r) => [
    r.booker, `${r.prodOutletPct.toFixed(1)}%`, r.calls, r.bills, `${r.prodCallPct.toFixed(1)}%`, r.dropSize, r.qtyCtn, r.skuPerBill,
    ...mChannels.flatMap((ch) => [r.vals[ch]?.booked ?? 0, r.vals[ch]?.executed ?? 0]),
    ...(data?.matrixHasOthers ? [r.others.booked, r.others.executed] : []),
    r.totalBooked, r.totalExecuted, r.contrib,
  ])
  const bookerTotals = ['GRAND TOTAL', '', (data?.bookerRows ?? []).reduce((t, r) => t + r.calls, 0), s?.bills ?? 0, '', s?.dropSize ?? 0, (data?.bookerRows ?? []).reduce((t, r) => t + r.qtyCtn, 0), s?.skuPerBill ?? 0,
    ...mChannels.flatMap((ch) => [
      (data?.bookerRows ?? []).reduce((t, r) => t + (r.vals[ch]?.booked ?? 0), 0),
      (data?.bookerRows ?? []).reduce((t, r) => t + (r.vals[ch]?.executed ?? 0), 0),
    ]),
    ...(data?.matrixHasOthers ? [(data?.bookerRows ?? []).reduce((t, r) => t + r.others.booked, 0), (data?.bookerRows ?? []).reduce((t, r) => t + r.others.executed, 0)] : []),
    s?.booked ?? 0, s?.executed ?? 0, '']

  const shopExportCols = shopCols.map((c) => ({ label: c.label, align: c.align, money: c.money }))
  const shopExportRows = (data?.shopRows ?? []).map((r) => [r.shop, r.code, r.city, r.address || '—', r.booker, r.channel, r.booked, r.executed, r.returns, r.net])
  const shopTotals = ['TOTAL', '', '', '', '', (data?.shopRows ?? []).reduce((t, r) => t + r.booked, 0), (data?.shopRows ?? []).reduce((t, r) => t + r.executed, 0), (data?.shopRows ?? []).reduce((t, r) => t + r.returns, 0), (data?.shopRows ?? []).reduce((t, r) => t + r.net, 0)]

  const subtitle = `${channelNames.length === 0 ? 'Sab Channels' : `Channels: ${channelNames.join(', ')}`}${booker ? ' • Booker filtered' : ''}${city ? ` • City: ${city}` : ''}`

  return (
    <div className="space-y-3">
      <FilterBar
        range={range} setRange={setRange} preset={preset} setPreset={setPreset}
        booker={booker} setBooker={setBooker} bookers={fopts.bookers}
        city={city} setCity={setCity} cities={fopts.cities}
        extra={<ChannelMultiSelect channels={fopts.channels ?? []} value={channelNames} onChange={setChannelNames} />}
        onRefresh={gate.load} loading={loading} armed={gate.armed} stale={gate.stale}
      />
      {!gate.armed ? (
        <ReportEmptyGate
          icon={Layers}
          title="Channel Wise Sale Report"
          desc="Shop channel (Retail, Wholesale, Kiryana...) select kar ke usi category ki sale dekhein — channel summary (strike rate), booker performance (Total Call, Prod Call, Drop Size, SKU/Bill, per-channel Booking/Execution, channel-wise contribution % — screenshot report jaisa) aur shop-wise detail locations ke sath."
          steps={[
            'Date range select karein — preset ya custom',
            'Channels select karein (multi) — ya khali chhorein = Sab Channels',
            'Booker/city filter optional — khaas booker ki performance dekhni ho to',
            "'Report Load Karein' dabayen — channel summary + booker performance + shop detail load hongi",
          ]}
          onLoad={gate.load}
          loading={loading}
        />
      ) : (
      <>
      {data && (
        <KpiRow
          items={[
            { label: 'Total Booking', value: `Rs ${fmt0(data.summary.booked)}`, sub: `${data.summary.bills} bills • ${data.summary.shopsServed}/${data.summary.activeShops} shops ne order diya`, tone: 'emerald' },
            { label: 'Total Execution', value: `Rs ${fmt0(data.summary.executed)}`, sub: `${data.summary.execPct.toFixed(1)}% delivered • Drop Size Rs ${fmt0(data.summary.dropSize)}`, tone: 'blue' },
            { label: 'NET Sale (Booked − Returns)', value: `Rs ${fmt0(data.summary.net)}`, sub: `Approved Returns Rs ${fmt0(data.summary.returns)}`, tone: 'amber' },
            { label: 'Overall Strike Rate', value: `${data.summary.strike.toFixed(1)}%`, sub: `Active shops ne uthaya • SKU/Bill ${data.summary.skuPerBill.toFixed(1)}`, tone: 'violet' },
          ]}
        />
      )}

      <SectionCard
        title="Channel Summary (har shop category ka hisaab)"
        right={
          <ExportButtons
            opts={{
              title: 'Channel Wise Sale Report',
              subtitle,
              distributor: user?.profile?.businessName ?? '—',
              period: rangeLabel(range),
              filename: `channel-sale-${range.from}_${range.to}`,
              landscape: true,
              footerNote: 'Booked = non-cancelled orders (Trade Offer minus). Executed = sirf delivered/partially-delivered bills. NET = Booked − Approved Returns. Strike Rate = channel ki shops jin ne order diya ÷ us channel ki total active shops. Drop Size = avg executed bill value. SKU/Bill = avg distinct SKUs per bill.',
              sections: [
                { heading: 'Channel Summary', cols: channelExportCols, rows: channelExportRows, totalsRow: channelTotals },
                { heading: 'Booker Performance (Channel-wise)', cols: bookerExportCols, rows: bookerExportRows, totalsRow: bookerTotals },
                { heading: 'Shop-wise Detail (Locations ke sath)', cols: shopExportCols, rows: shopExportRows, totalsRow: shopTotals },
              ],
            }}
          />
        }
      >
        <DataTable cols={channelCols} rows={data?.channelRows ?? []} totals={true} empty="Is period mein selected channels ki koi sale nahi — channel ya date badal kar Refresh karein" />
      </SectionCard>

      <SectionCard title={`Booker Performance — Channel-wise (${(data?.bookerRows ?? []).length} bookers)`}>
        <DataTable cols={bookerCols} rows={bookerDisplayRows} totals={true} empty="Is period mein kisi booker ne selected channels mein sale nahi ki" />
      </SectionCard>

      <SectionCard title={`Shop-wise Detail — Locations ke sath (${(data?.shopRows ?? []).length} shops)`}>
        <DataTable cols={shopCols} rows={data?.shopRows ?? []} totals={true} empty="Koi shop ne selected channels mein order nahi diya" />
      </SectionCard>

      <p className="text-[11px] text-slate-400">
        <b>Booking</b> = order book hua (non-cancelled, Trade Offer minus) • <b>Execution</b> = bill deliver ho gaya (DELIVERED / PARTIALLY_DELIVERED) — screenshot ke Booking/Execution columns yehi hain.
        <b> Total Call</b> = PJP visits jo booker ne actually kiye (check-in/completed) • <b>Prod Call</b> = bills bane • <b>% Prod Call</b> = conversion • <b>Drop Size</b> = avg executed bill value • <b>SKU/Bill</b> = avg distinct SKUs per bill.
        Channels Outlets ke <b>Channel</b> field (Shop Categories) se aate hain — booker matrix mein top 4 channels ke columns, baaqi &quot;Doosre&quot; mein; har channel ka poora hisaab upar Channel Summary mein.
      </p>
      </>
      )}
    </div>
  )
}
