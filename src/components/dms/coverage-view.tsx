'use client'

/**
 * Task 144 — Aaj ki Coverage view (DISTRIBUTOR).
 *
 * "Orderbooker ne kis shop ko visit kia, kis ko miss kia, kitnon ka order bna or
 * kitnon ka nai" — is sawal ka jawab ek page par, orderbooker-wise:
 *
 * - Source of truth ASSIGNMENT hai (Outlet.salesmanId + visitDays) — Visit Map sirf
 *   PJP plans dikhata tha jo booker app khole tab hi bante hain; yahan booker ne app
 *   khola ya nahi, aaj ki due shops sab dikhti hain (missed bhi).
 * - Har shop: VISITED (check-in time + GPS chip) | MISSED (red) | PENDING
 * - Har visit: order bana ya nahi — orderCount + amount (us din ke non-cancelled bills)
 * - Date picker past days ka review bhi deta hai (kal kya hua tha).
 *
 * Missed rule: guzar chuki date par check-in nahi, YA aaj 18:00 (Karachi) ke baad bhi
 * check-in nahi, YA booker ne khud MISSED mark kiya.
 *
 * Data: /api/coverage?date=&salesmanId=
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { ClipboardCheck, Loader2, LocateFixed, ListX, ShoppingCart, CalendarDays, ListChecks, AlertTriangle, MapPin } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useToast } from '@/hooks/use-toast'
import { useDMS } from '@/lib/dms-store'
import { fmtPKR } from '@/lib/dms-api'

interface CoverageRow {
  outletId: string
  name: string
  code: string
  code4: string | null
  channel: string
  address: string | null
  lat: number | null
  lng: number | null
  visitStatus: 'VISITED' | 'MISSED' | 'PENDING'
  dbStatus: string | null
  checkInAt: string | null
  hasGps: boolean
  // Task 145: aaj ki booker GPS (order-time pehle, warna check-in) + location mismatch red flag
  todayGpsLat: number | null
  todayGpsLng: number | null
  todayGpsSource: 'ORDER' | 'CHECK-IN' | null
  locDistance: number | null
  locMismatch: boolean
  orderCount: number
  orderAmount: number
}

interface CoverageGroup {
  salesmanId: string
  salesmanName: string
  rows: CoverageRow[]
  stats: { assigned: number; visited: number; missed: number; pending: number; withOrder: number; noOrder: number; orderAmount: number; coveragePct: number }
}

interface CoverageData {
  date: string
  dayCode: string
  fridayOff: boolean
  groups: CoverageGroup[]
  stats: { assigned: number; visited: number; missed: number; pending: number; withOrder: number; noOrder: number; orderAmount: number; coveragePct: number }
}

type FilterKey = 'all' | 'VISITED' | 'MISSED' | 'PENDING' | 'NO_ORDER' | 'LOC_ISSUE'

const FILTERS: { key: FilterKey; label: string; cls: string; icon: LucideIcon }[] = [
  { key: 'all', label: 'Sab', cls: 'border-slate-300 bg-slate-600', icon: ListChecks },
  { key: 'VISITED', label: 'Visited', cls: 'border-emerald-600 bg-emerald-600', icon: LocateFixed },
  { key: 'MISSED', label: 'Missed', cls: 'border-red-600 bg-red-600', icon: ListX },
  { key: 'PENDING', label: 'Pending', cls: 'border-amber-500 bg-amber-500', icon: CalendarDays },
  { key: 'NO_ORDER', label: 'Visit — No Order', cls: 'border-orange-600 bg-orange-600', icon: ShoppingCart },
  // Task 145: aaj ki GPS shop ke pin se 150m+ door = location issue (red flag)
  { key: 'LOC_ISSUE', label: 'Location Issue', cls: 'border-red-500 bg-red-500', icon: AlertTriangle },
]

const STATUS_CHIP: Record<string, string> = {
  VISITED: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  MISSED: 'border-red-200 bg-red-50 text-red-700',
  PENDING: 'border-amber-200 bg-amber-50 text-amber-700',
}
const STATUS_TEXT: Record<string, string> = { VISITED: 'Visited', MISSED: 'Missed', PENDING: 'Pending' }

function todayLocal(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function fmtTime(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function KPI({ icon: Icon, label, value, cls }: { icon: LucideIcon; label: string; value: string | number; cls: string }) {
  return (
    <Card className={`border ${cls}`}>
      <CardContent className="p-3 flex items-center gap-2.5">
        <Icon className="h-4.5 w-4.5 shrink-0" />
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-wide opacity-70 truncate">{label}</p>
          <p className="text-lg font-bold leading-tight">{value}</p>
        </div>
      </CardContent>
    </Card>
  )
}

export function CoverageView() {
  const { user } = useDMS()
  const { toast } = useToast()
  const [date, setDate] = useState(todayLocal())
  const [booker, setBooker] = useState('all')
  const [filter, setFilter] = useState<FilterKey>('all')
  const [data, setData] = useState<CoverageData | null>(null)
  const [loading, setLoading] = useState(true)
  // Task 145: admin location update — confirm strip (purani vs nayi GPS) + save state
  const [confirmLocId, setConfirmLocId] = useState<string | null>(null)
  const [locSaving, setLocSaving] = useState(false)

  const canManage = user?.role === 'DISTRIBUTOR'

  const load = useCallback(async () => {
    if (!user) return
    setLoading(true)
    try {
      const res = await fetch(`/api/coverage?userId=${user.id}&date=${date}${booker !== 'all' ? `&salesmanId=${booker}` : ''}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Coverage load failed')
      setData(json as CoverageData)
    } catch (e) {
      toast({ title: 'Coverage fail', description: e instanceof Error ? e.message : 'Unknown error', variant: 'destructive' })
    } finally {
      setLoading(false)
    }
  }, [user?.id, date, booker])

  useEffect(() => {
    load()
  }, [load])

  const groups = useMemo(
    () =>
      (data?.groups ?? [])
        .map((g) => ({
          ...g,
          rows: g.rows.filter((r: CoverageRow) => {
            if (filter === 'all') return true
            if (filter === 'NO_ORDER') return r.visitStatus === 'VISITED' && r.orderCount === 0
            if (filter === 'LOC_ISSUE') return r.locMismatch
            return r.visitStatus === filter
          }),
        }))
        .filter((g) => g.rows.length > 0),
    [data, filter],
  )

  const bookerOptions = useMemo(() => {
    const set = new Map<string, string>()
    for (const g of data?.groups ?? []) set.set(g.salesmanId, g.salesmanName)
    return [...set.entries()]
  }, [data])

  // Task 145: shop ki location booker ki aaj ki GPS par set — sirf DISTRIBUTOR (admin)
  async function applyLoc(r: CoverageRow) {
    if (r.todayGpsLat == null || r.todayGpsLng == null) return
    setLocSaving(true)
    try {
      const res = await fetch(`/api/outlets/${r.outletId}/location`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lat: r.todayGpsLat, lng: r.todayGpsLng, source: r.todayGpsSource, date }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Location update failed')
      toast({
        title: 'Location Update Ho Gayi ✓',
        description: `${r.name} ka pin ab booker ki ${r.todayGpsSource === 'CHECK-IN' ? 'check-in' : 'order-time'} GPS par set hai — Shops Map par naya pin nazar aayega`,
      })
      setConfirmLocId(null)
      load()
    } catch (e) {
      toast({ title: 'Location update fail', description: e instanceof Error ? e.message : 'Unknown error', variant: 'destructive' })
    } finally {
      setLocSaving(false)
    }
  }

  const KPIs = data?.stats

  return (
    <div className="h-full flex flex-col gap-3 overflow-y-auto">
      {/* Header: filters */}
      <div className="flex items-center gap-2 flex-wrap shrink-0">
        <div className="flex items-center gap-2 mr-auto">
          <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-emerald-600 to-teal-500 flex items-center justify-center shadow-md shadow-emerald-600/25">
            <ClipboardCheck className="h-5 w-5 text-white" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900 leading-tight">Aaj ki Coverage</h1>
            <p className="text-xs text-slate-500">Orderbooker-wise shops — kaun si visit hui, kaun si miss, order kis kis ka bana</p>
          </div>
        </div>
        <input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="h-9 rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-700 shadow-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
        />
        <Select value={booker} onValueChange={setBooker}>
          <SelectTrigger className="h-9 w-[190px] text-sm">
            <SelectValue placeholder="Order Booker" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Saare Order Bookers</SelectItem>
            {bookerOptions.map(([id, name]) => (
              <SelectItem key={id} value={id}>{name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Jumma OFF banner */}
      {data?.fridayOff && (
        <div className="shrink-0 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
          <b>Jumma OFF hai ({data.dayCode})</b> — aaj kisi booker ki route nahi (Settings se toggle off ho sakta hai). Sirf unplanned orders ki ijazat hai.
        </div>
      )}

      {/* KPI row */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 shrink-0">
        <KPI icon={ListChecks} label="Assigned" value={KPIs?.assigned ?? 0} cls="border-slate-200 bg-white text-slate-700" />
        <KPI icon={LocateFixed} label="Visited" value={KPIs?.visited ?? 0} cls="border-emerald-200 bg-emerald-50 text-emerald-700" />
        <KPI icon={ListX} label="Missed" value={KPIs?.missed ?? 0} cls="border-red-200 bg-red-50 text-red-700" />
        <KPI icon={ShoppingCart} label="Order Bana" value={KPIs?.withOrder ?? 0} cls="border-blue-200 bg-blue-50 text-blue-700" />
        <KPI icon={ShoppingCart} label="Visit — No Order" value={KPIs?.noOrder ?? 0} cls="border-orange-200 bg-orange-50 text-orange-700" />
        <KPI icon={ClipboardCheck} label="Order Amount" value={fmtPKR(KPIs?.orderAmount ?? 0)} cls="border-indigo-200 bg-indigo-50 text-indigo-700" />
      </div>

      {/* Quick filters */}
      <div className="flex items-center gap-1.5 flex-wrap shrink-0">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            className={`h-7 rounded-full border px-3 text-[11px] font-medium transition-colors ${
              filter === f.key ? `${f.cls} text-white shadow-sm` : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            {f.label}
          </button>
        ))}
        {KPIs && KPIs.assigned > 0 && (
          <span className="ml-auto text-[11px] text-slate-400">Coverage <b className="text-slate-600">{KPIs.coveragePct}%</b> · {data?.dayCode} · {data?.date}</span>
        )}
      </div>

      {/* Booker-wise groups */}
      <div className="flex-1 min-h-[300px] space-y-3">
        {loading ? (
          <div className="h-full min-h-[200px] flex items-center justify-center bg-white border border-slate-200 rounded-xl text-slate-400 gap-2 text-sm">
            <Loader2 className="h-4 w-4 animate-spin" /> Coverage load ho rahi hai...
          </div>
        ) : groups.length === 0 ? (
          <div className="h-full min-h-[200px] flex flex-col items-center justify-center bg-white border border-slate-200 rounded-xl text-center px-8 gap-1.5">
            <ListChecks className="h-7 w-7 text-slate-300" />
            <p className="text-sm text-slate-500">
              {data?.fridayOff
                ? 'Jumma OFF — aaj koi route nahi.'
                : KPIs && KPIs.assigned === 0
                  ? 'Aaj kisi booker ki koi shop assign nahi hai — Outlets page par shop ko booker + din assign karein.'
                  : 'Is filter par koi shop nahi mili.'}
            </p>
          </div>
        ) : (
          groups.map((g) => (
            <Card key={g.salesmanId} className="border-slate-200 overflow-hidden">
              {/* Booker header + mini stats */}
              <div className="flex items-center justify-between gap-2 flex-wrap bg-slate-50/95 px-3.5 py-2 border-b border-slate-100">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-sm font-bold text-slate-800 truncate">{g.salesmanName}</span>
                  <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-500">{g.stats.assigned} shops</span>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap text-[10.5px] font-medium">
                  <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-emerald-700">✓ {g.stats.visited} visited</span>
                  <span className="rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-red-700">✗ {g.stats.missed} missed</span>
                  {g.stats.pending > 0 && <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-amber-700">{g.stats.pending} pending</span>}
                  <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-blue-700">{g.stats.withOrder} orders</span>
                  <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-indigo-700">{fmtPKR(g.stats.orderAmount)}</span>
                  <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-slate-500">{g.stats.coveragePct}% coverage</span>
                </div>
              </div>
              {/* Shop rows */}
              <ul>
                {g.rows.map((r) => (
                  <li
                    key={r.outletId}
                    className={`flex items-center gap-2 px-3.5 py-2 text-xs border-t border-slate-50 ${
                      r.visitStatus === 'MISSED'
                        ? 'bg-red-50/40'
                        : r.locMismatch
                          ? 'bg-amber-50/80' // Task 145: location mismatch — shop highlight (red flag)
                          : ''
                    }`}
                  >
                    <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${STATUS_CHIP[r.visitStatus]}`}>
                      {STATUS_TEXT[r.visitStatus]}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-slate-800 truncate">
                        <span className="font-mono text-[10px] text-slate-400 mr-1.5">{r.code4 ?? r.code}</span>
                        {r.name}
                      </p>
                      <p className="text-[10px] text-slate-400 truncate">
                        {r.channel}
                        {r.address ? ` · ${r.address}` : ''}
                        {r.checkInAt ? ` · Check-in ${fmtTime(r.checkInAt)}` : ''}
                        {r.hasGps && <span className="ml-1 font-bold text-blue-600">GPS ✓</span>}
                        {!r.hasGps && r.visitStatus === 'VISITED' && <span className="ml-1 font-semibold text-slate-400">No GPS</span>}
                        {/* Task 145: RED FLAG — aaj ki GPS shop ke saved pin se 150m+ door */}
                        {r.locMismatch && (
                          <span className="ml-1.5 inline-flex items-center gap-0.5 rounded-full border border-red-300 bg-red-50 px-1.5 py-0 font-bold text-red-600">
                            <AlertTriangle className="h-2.5 w-2.5" /> GPS {r.locDistance}m door
                          </span>
                        )}
                      </p>
                    </div>
                    {/* Task 145: admin location update — booker ki aaj ki GPS par pin fix */}
                    {canManage && r.todayGpsLat != null && (r.lat == null || r.locMismatch) && confirmLocId !== r.outletId && (
                      <button
                        type="button"
                        onClick={() => setConfirmLocId(r.outletId)}
                        className="shrink-0 inline-flex items-center gap-1 rounded-full border border-orange-300 bg-orange-50 px-2 py-0.5 text-[10.5px] font-bold text-orange-700 hover:bg-orange-100 transition-colors"
                      >
                        <MapPin className="h-3 w-3" /> {r.lat == null ? 'Pin Set' : 'Pin Update'}
                      </button>
                    )}
                    {/* Order badge */}
                    {r.orderCount > 0 ? (
                      <span className="shrink-0 rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10.5px] font-bold text-blue-700">
                        {fmtPKR(r.orderAmount)} · {r.orderCount} bill{r.orderCount > 1 ? 's' : ''}
                      </span>
                    ) : r.visitStatus === 'VISITED' ? (
                      <span className="shrink-0 rounded-full border border-orange-200 bg-orange-50 px-2 py-0.5 text-[10.5px] font-semibold text-orange-700">No order</span>
                    ) : (
                      <span className="shrink-0 text-[10.5px] text-slate-300">—</span>
                    )}
                  </li>
                ))}
                {/* Task 145: location update confirm — purani pin vs aaj ki GPS, distance ke sath */}
                {g.rows.filter((r) => r.outletId === confirmLocId).map((r) => (
                  <li key={`${r.outletId}-confirm`} className="border-t border-amber-200 bg-amber-50 px-3.5 py-2.5">
                    <p className="text-[11px] text-slate-700">
                      <b>{r.name}</b> — purani location: {r.lat != null && r.lng != null ? `${r.lat.toFixed(5)}, ${r.lng.toFixed(5)}` : 'koi pin nahi'}
                      {r.locDistance != null && <> · aaj ki GPS <b className="text-red-600">{r.locDistance}m door</b></>}
                    </p>
                    <p className="text-[10px] text-slate-500 mt-0.5">
                      Nayi location (booker ki {r.todayGpsSource === 'CHECK-IN' ? 'check-in' : 'order-time'} GPS — app se {r.todayGpsSource === 'CHECK-IN' ? 'check-in' : 'order lete'} waqt): {r.todayGpsLat?.toFixed(5)}, {r.todayGpsLng?.toFixed(5)}. Update ke baad ye location phir LOCK ho jayegi.
                    </p>
                    <div className="flex gap-1.5 mt-1.5">
                      <button
                        type="button"
                        onClick={() => applyLoc(r)}
                        disabled={locSaving}
                        className="h-7 rounded-md bg-orange-600 px-2.5 text-[11px] font-semibold text-white hover:bg-orange-700 disabled:opacity-60 transition-colors"
                      >
                        {locSaving ? 'Save ho raha hai...' : 'Haan, Update Karo'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmLocId(null)}
                        className="h-7 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          ))
        )}
      </div>

      {/* Rules footnote */}
      {KPIs && KPIs.assigned > 0 && (
        <p className="shrink-0 text-[11px] text-slate-400 leading-relaxed">
          <b>Missed</b> = guzar chuki date par check-in nahi hua, ya aaj 18:00 (Karachi) ke baad bhi check-in nahi, ya booker ne khud missed mark kiya.
          <b> Order Amount</b> = us din un shops par ke non-cancelled bills. <b>Location Issue</b> = booker ki aaj ki GPS shop ke saved pin se 150m+ door — Pin Update se location theek karein (sirf admin).
          <b> Location LOCK</b> = shop ki location ek dafa set hoti hai, phir sirf yahan se (booker ki order GPS) update hoti hai. Route AUTO hai — Outlets page par shop ko booker + din assign karo.
        </p>
      )}
    </div>
  )
}
