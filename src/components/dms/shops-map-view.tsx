'use client'

/**
 * Task 144 — Shops Map view (DISTRIBUTOR).
 *
 * Field Operations ke map family ka 3rd page — Visit Map aaj ke visits ka context hai,
 * ye page SAB shops ki geography ka hai (date se farq nahi padta):
 * - KPIs: total shops, GPS pinned, missing pins, bookers
 * - Map: har GPS-wali shop ka pin, ORDER BOOKER ke color se — kisi bhi din ka
 *   poora network ek nazar mein
 * - Side list: search + booker filter; pinned row click → map us shop par fly karta hai
 * - Unpinned shops list mein "No GPS" ke sath — Outlets page par Edit → Capture GPS
 *   se pin hoti hain (ya booker ki check-in se auto-backfill, Task 143-d)
 *
 * Data: /api/shops-map
 */

import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Loader2, MapPinOff, Store, Users, MapPinned, Search } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useToast } from '@/hooks/use-toast'
import type { MapPoint, MapFocus } from './map-canvas'

// Leaflet sirf client par — SSR off
const MapCanvas = dynamic(() => import('./map-canvas').then((m) => m.MapCanvas), {
  ssr: false,
  loading: () => (
    <div className="h-full w-full flex items-center justify-center bg-slate-100 rounded-xl text-slate-400 text-sm gap-2">
      <Loader2 className="h-4 w-4 animate-spin" /> Map load ho raha hai...
    </div>
  ),
})

interface ShopRow {
  id: string
  name: string
  code: string
  code4: string | null
  channel: string
  address: string | null
  lat: number | null
  lng: number | null
  salesmanId: string | null
  salesmanName: string | null
  isActive: boolean
  visitDays: string
}

interface ShopsMapData {
  salesmen: { id: string; name: string }[]
  shops: ShopRow[]
  stats: { total: number; pinned: number; unpinned: number; bookers: number }
}

// Booker colors — visit-map route palette ka barha hua version (10 bookers tak distinct)
const BOOKER_COLORS = ['#2563eb', '#7c3aed', '#0d9488', '#d97706', '#db2777', '#4f46e5', '#0891b2', '#65a30d', '#e11d48', '#ca8a04']
const UNASSIGNED_COLOR = '#64748b'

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

export function ShopsMapView() {
  const { toast } = useToast()
  const [booker, setBooker] = useState('all')
  const [query, setQuery] = useState('')
  const [data, setData] = useState<ShopsMapData | null>(null)
  const [loading, setLoading] = useState(true)
  const [focus, setFocus] = useState<MapFocus | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/shops-map${booker !== 'all' ? `?salesmanId=${booker}` : ''}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Shops map load failed')
      setData(json as ShopsMapData)
    } catch (e) {
      toast({ title: 'Shops Map fail', description: e instanceof Error ? e.message : 'Unknown error', variant: 'destructive' })
    } finally {
      setLoading(false)
    }
  }, [booker])

  useEffect(() => {
    load()
  }, [load])

  // Booker → color (salesmen sorted order se stable assignment)
  const colorOf = useMemo(() => {
    const map = new Map<string, string>()
    ;(data?.salesmen ?? []).forEach((s, i) => map.set(s.id, BOOKER_COLORS[i % BOOKER_COLORS.length]))
    return map
  }, [data])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (data?.shops ?? []).filter((s) => {
      if (!q) return true
      return (
        s.name.toLowerCase().includes(q) ||
        s.code.toLowerCase().includes(q) ||
        (s.code4 ?? '').includes(q) ||
        (s.address ?? '').toLowerCase().includes(q)
      )
    })
  }, [data, query])

  const pinnedShops = filtered.filter((s) => s.lat != null && s.lng != null)
  const unpinnedShops = filtered.filter((s) => s.lat == null || s.lng == null)

  const points: MapPoint[] = useMemo(
    () =>
      pinnedShops.map((s) => ({
        id: `shop-${s.id}`,
        lat: s.lat as number,
        lng: s.lng as number,
        status: 'SHOP',
        kind: 'shop',
        name: s.name,
        code: s.code4 ? `${s.code4} (${s.code})` : s.code,
        channel: s.channel,
        checkInAt: null,
        sequence: 0,
        salesmanName: s.salesmanName ?? '',
        color: s.salesmanId ? colorOf.get(s.salesmanId) ?? UNASSIGNED_COLOR : UNASSIGNED_COLOR,
      })),
    [pinnedShops, colorOf],
  )

  const KPIs = data?.stats

  return (
    <div className="h-full flex flex-col gap-3 overflow-y-auto">
      {/* Header: filters */}
      <div className="flex items-center gap-2 flex-wrap shrink-0">
        <div className="flex items-center gap-2 mr-auto">
          <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-indigo-600 to-violet-500 flex items-center justify-center shadow-md shadow-indigo-600/25">
            <MapPinned className="h-5 w-5 text-white" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900 leading-tight">Shops Map</h1>
            <p className="text-xs text-slate-500">Sab shops ki locations ek nazar me — booker-wise colors, GPS pin health</p>
          </div>
        </div>
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Shop / code / area search..."
            className="h-9 w-[200px] rounded-md border border-slate-200 bg-white pl-8 pr-3 text-sm text-slate-700 shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          />
        </div>
        <Select value={booker} onValueChange={setBooker}>
          <SelectTrigger className="h-9 w-[190px] text-sm">
            <SelectValue placeholder="Order Booker" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Saare Order Bookers</SelectItem>
            {(data?.salesmen ?? []).map((s) => (
              <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* KPI row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 shrink-0">
        <KPI icon={Store} label="Total Shops" value={KPIs?.total ?? 0} cls="border-slate-200 bg-white text-slate-700" />
        <KPI icon={MapPinned} label="GPS Pinned" value={KPIs?.pinned ?? 0} cls="border-emerald-200 bg-emerald-50 text-emerald-700" />
        <KPI icon={MapPinOff} label="Pin Missing" value={KPIs?.unpinned ?? 0} cls="border-amber-200 bg-amber-50 text-amber-700" />
        <KPI icon={Users} label="Order Bookers" value={KPIs?.bookers ?? 0} cls="border-indigo-200 bg-indigo-50 text-indigo-700" />
      </div>

      {/* Map + list */}
      <div className="flex-1 min-h-[420px] grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-3">
        <div className="relative min-h-[380px] rounded-xl border border-slate-200 overflow-hidden">
          {loading ? (
            <div className="absolute inset-0 flex items-center justify-center bg-slate-50 text-slate-400 gap-2 text-sm">
              <Loader2 className="h-4 w-4 animate-spin" /> Shops load ho rahi hain...
            </div>
          ) : pinnedShops.length === 0 ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-50 text-center px-8 gap-2">
              <MapPinOff className="h-8 w-8 text-slate-300" />
              <p className="text-sm text-slate-500">
                {KPIs && KPIs.total > 0
                  ? `Koi shop abhi GPS pinned nahi — ${KPIs.total} shops pin ka intezar kar rahi hain.`
                  : 'Koi shop nahi mili.'}
              </p>
              {KPIs && KPIs.unpinned > 0 && (
                <Link href="/outlets" className="text-xs font-medium text-indigo-600 hover:text-indigo-700 underline underline-offset-2">
                  Outlets page → shop Edit karo → dukaan par khade ho kar "Capture GPS"
                </Link>
              )}
            </div>
          ) : (
            <MapCanvas points={points} routes={[]} focus={focus} />
          )}
          {/* Legend — booker colors */}
          {(data?.salesmen.length ?? 0) > 0 && (
            <div className="absolute bottom-2 left-2 z-[1000] bg-white/95 border border-slate-200 rounded-lg px-2.5 py-1.5 flex items-center gap-2.5 text-[10.5px] text-slate-600 shadow-sm flex-wrap max-w-[70%]">
              {(data?.salesmen ?? []).map((s) => (
                <span key={s.id} className="flex items-center gap-1">
                  <span className="inline-block h-2.5 w-2.5 rounded-full border border-white shadow-sm" style={{ background: colorOf.get(s.id) }} /> {s.name}
                </span>
              ))}
              <span className="flex items-center gap-1">
                <span className="inline-block h-2.5 w-2.5 rounded-full border border-white shadow-sm" style={{ background: UNASSIGNED_COLOR }} /> No booker
              </span>
            </div>
          )}
        </div>

        {/* Side list */}
        <Card className="border-slate-200 flex flex-col overflow-hidden">
          <CardContent className="p-0 flex-1 overflow-y-auto">
            <div className="sticky top-0 bg-slate-50/95 backdrop-blur px-3 py-1.5 text-xs font-bold text-slate-700 flex items-center justify-between border-b border-slate-100">
              <span>Shops ({filtered.length})</span>
              <span className="text-[10px] font-medium text-slate-400 uppercase">{pinnedShops.length} pinned · {unpinnedShops.length} missing</span>
            </div>
            {/* Pinned (clickable) */}
            <ul>
              {pinnedShops.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => s.lat != null && s.lng != null && setFocus({ lat: s.lat, lng: s.lng, ts: Date.now() })}
                    className="w-full flex items-center gap-2 px-3 py-1.5 text-xs border-t border-slate-50 text-left hover:bg-indigo-50/60 transition-colors"
                  >
                    <span className="inline-block h-2.5 w-2.5 rounded-full border border-white shadow-sm shrink-0" style={{ background: s.salesmanId ? colorOf.get(s.salesmanId) ?? UNASSIGNED_COLOR : UNASSIGNED_COLOR }} />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-slate-700 truncate">{s.name}</p>
                      <p className="text-[10px] text-slate-400">
                        {s.code4 ?? s.code}{s.salesmanName ? ` · ${s.salesmanName}` : ''}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">GPS ✓</span>
                  </button>
                </li>
              ))}
            </ul>
            {/* Unpinned (hint rows) */}
            {unpinnedShops.length > 0 && (
              <>
                <div className="sticky top-[30px] bg-amber-50/95 backdrop-blur px-3 py-1.5 text-[10px] font-bold text-amber-700 uppercase tracking-wide border-y border-amber-100">
                  GPS Missing ({unpinnedShops.length}) — Outlets → Edit → Capture GPS
                </div>
                <ul>
                  {unpinnedShops.map((s) => (
                    <li key={s.id} className="flex items-center gap-2 px-3 py-1.5 text-xs border-t border-slate-50">
                      <span className="inline-block h-2.5 w-2.5 rounded-full border border-white shadow-sm shrink-0 bg-slate-200" />
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-slate-500 truncate">{s.name}</p>
                        <p className="text-[10px] text-slate-400">
                          {s.code4 ?? s.code}{s.salesmanName ? ` · ${s.salesmanName}` : ''}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">No GPS</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {filtered.length === 0 && (
              <div className="px-6 py-10 text-center text-sm text-slate-400">Koi shop match nahi hui.</div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Pin guide footer */}
      {KPIs && KPIs.unpinned > 0 && (
        <div className="shrink-0 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
          <b>{KPIs.unpinned} shops ki GPS missing hai</b> — map par pin nahi ban sakti. 2 tareeqay:
          (1) <Link href="/outlets" className="font-semibold underline underline-offset-2">Outlets</Link> page par shop <b>Edit</b> karo aur dukaan ke samne khade ho kar <b>Capture GPS</b> dabao;
          (2) booker roz wahan check-in kare — pehli check-in par location <b>auto-save</b> ho jati hai.
        </div>
      )}
    </div>
  )
}
