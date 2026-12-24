'use client'

/**
 * Task 36 — MapCanvas: react-leaflet (OpenStreetMap tiles, no API key) inner component.
 * Parent (visit-map.tsx) ise dynamic(() => import, { ssr: false }) se load karta hai
 * kyunki Leaflet window object maangta hai.
 *
 * - Har visit = CircleMarker (color by status) + tooltip (dukaan, code, time)
 * - Routes: per-salesman polyline of CHECKED_IN/COMPLETED visits (checkIn time order)
 * - FitBounds jab points change hon; empty ho to Pakistan center default
 */

import { useEffect } from 'react'
import { MapContainer, TileLayer, CircleMarker, Tooltip, Polyline, useMap } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'

export interface MapPoint {
  id: string
  lat: number
  lng: number
  status: string // PENDING | CHECKED_IN | COMPLETED | MISSED
  kind?: 'outlet' | 'gps' | 'shop' // outlet = dukaan ka saved pin, gps = booker app ki check-in location (Task 143-c), shop = saari GPS-wali shops ki hamesha-on layer (Task 143-e)
  name: string
  code: string
  channel: string
  checkInAt: string | null
  sequence: number
  salesmanName: string
  // Task 144 — Shops Map: booker-wise color (nahi diya to default grey/status color)
  color?: string
}

/** Task 144 — Shops Map side-list click par map us pin par fly karta hai (ts = re-trigger key) */
export interface MapFocus {
  lat: number
  lng: number
  ts: number
}

export interface MapRoute {
  salesmanId: string
  coords: [number, number][]
}

const STATUS_COLOR: Record<string, string> = {
  PENDING: '#94a3b8', // slate
  CHECKED_IN: '#f59e0b', // amber — abhi dukaan par
  COMPLETED: '#10b981', // emerald — visit mukammal
  MISSED: '#ef4444', // red
}

const ROUTE_COLORS = ['#2563eb', '#7c3aed', '#0d9488', '#d97706', '#db2777', '#4f46e5']

function FitBounds({ points }: { points: MapPoint[] }) {
  const map = useMap()
  useEffect(() => {
    if (points.length === 0) {
      map.setView([30.3753, 69.3451], 5) // Pakistan center
      return
    }
    if (points.length === 1) {
      map.setView([points[0].lat, points[0].lng], 15)
      return
    }
    const lats = points.map((p) => p.lat)
    const lngs = points.map((p) => p.lng)
    // setBounds ko map.fitBounds se pehle invalidateSize ke sath use karo — container render timing
    map.invalidateSize()
    map.fitBounds(
      [
        [Math.min(...lats), Math.min(...lngs)],
        [Math.max(...lats), Math.max(...lngs)],
      ],
      { padding: [45, 45], maxZoom: 16 },
    )
  }, [map, points])
  return null
}

/** Task 144 — side-list click se flyTo (Shops Map). focus.ts change hone par dobara chalta hai. */
function FocusHandler({ focus }: { focus: MapFocus | null }) {
  const map = useMap()
  useEffect(() => {
    if (focus) map.flyTo([focus.lat, focus.lng], 16, { duration: 0.8 })
  }, [map, focus])
  return null
}

function fmtTime(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function MapCanvas({ points, routes, focus }: { points: MapPoint[]; routes: MapRoute[]; focus?: MapFocus | null }) {
  // Task 143-e: render order — shops (sab se neeche) → outlet pins → GPS dots (sab se upar)
  const shopPoints = points.filter((p) => p.kind === 'shop')
  const outletPoints = points.filter((p) => p.kind !== 'gps' && p.kind !== 'shop')
  const gpsPoints = points.filter((p) => p.kind === 'gps')
  return (
    <MapContainer
      center={[30.3753, 69.3451]}
      zoom={5}
      className="h-full w-full rounded-xl z-0"
      scrollWheelZoom
      preferCanvas
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <FitBounds points={points} />
      <FocusHandler focus={focus ?? null} />

      {routes.map((r, i) => (
        <Polyline
          key={`route-${r.salesmanId}`}
          positions={r.coords}
          pathOptions={{ color: ROUTE_COLORS[i % ROUTE_COLORS.length], weight: 3, opacity: 0.65, dashArray: '6 6' }}
        />
      ))}

      {/* Task 143-e — SAARI SHOPS LAYER: GPS-wali har shop ka chhota grey dot, hamesha on.
          Pehle map sirf aaj ke PJP plans par depend karta tha — plan na ho to khali lagta tha.
          Ab shops hamesha nazar aati hain (tooltip: naam/code); visits un par colored pins ban kar aate hain.
          Task 144 — Shops Map isi layer ko booker-color + baray radius ke sath reuse karta hai (p.color). */}
      {shopPoints.map((p) => (
        <CircleMarker
          key={p.id}
          center={[p.lat, p.lng]}
          radius={p.color ? 6.5 : 4}
          pathOptions={{
            color: '#ffffff',
            weight: 1.5,
            fillColor: p.color ?? '#64748b',
            fillOpacity: 0.85,
          }}
        >
          <Tooltip direction="top" offset={[0, -6]}>
            <div className="text-xs leading-snug">
              <div className="font-bold">{p.name}</div>
              <div className="text-slate-500">{p.code} &middot; {p.channel}</div>
              {p.salesmanName && <div className="text-slate-500">Booker: {p.salesmanName}</div>}
              <div className="text-slate-400">Shop location (saved)</div>
            </div>
          </Tooltip>
        </CircleMarker>
      ))}

      {outletPoints.map((p) => (
        <CircleMarker
          key={p.id}
          center={[p.lat, p.lng]}
          radius={p.status === 'PENDING' ? 6 : 8}
          pathOptions={{
            color: '#ffffff',
            weight: 2,
            fillColor: STATUS_COLOR[p.status] ?? '#94a3b8',
            fillOpacity: 0.92,
          }}
        >
          <Tooltip direction="top" offset={[0, -6]}>
            <div className="text-xs leading-snug">
              <div className="font-bold">{p.name}</div>
              <div className="text-slate-500">{p.code} &middot; {p.channel}</div>
              <div>
                <span
                  className="inline-block h-2 w-2 rounded-full mr-1 align-middle"
                  style={{ background: STATUS_COLOR[p.status] ?? '#94a3b8' }}
                />
                {p.status.replace('_', ' ')}
                {p.checkInAt ? ` — ${fmtTime(p.checkInAt)}` : ''}
              </div>
              <div className="text-slate-400">{p.salesmanName}</div>
            </div>
          </Tooltip>
        </CircleMarker>
      ))}

      {/* Task 143-c — BOOKER GPS DOTS: booker app se Check-In ke waqt captured asli location.
          Pehle ye data DB mein save to hota tha magar map par draw nahi hota tha (Task 36 bug) —
          isi liye "booker ki location map par nai aati" complaint aayi thi. Ab BLUE dot = booker GPS. */}
      {gpsPoints.map((p) => (
        <CircleMarker
          key={p.id}
          center={[p.lat, p.lng]}
          radius={5}
          pathOptions={{
            color: '#ffffff',
            weight: 1.5,
            fillColor: '#2563eb',
            fillOpacity: 0.95,
          }}
        >
          <Tooltip direction="top" offset={[0, -6]}>
            <div className="text-xs leading-snug">
              <div className="font-bold text-blue-700">Booker GPS (app location)</div>
              <div className="text-slate-500">{p.name}</div>
              <div>{p.checkInAt ? `Check-in — ${fmtTime(p.checkInAt)}` : 'Check-in'}</div>
              <div className="text-slate-400">{p.salesmanName}</div>
            </div>
          </Tooltip>
        </CircleMarker>
      ))}
    </MapContainer>
  )
}

export default MapCanvas
