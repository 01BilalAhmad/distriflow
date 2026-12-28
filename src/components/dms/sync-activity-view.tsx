'use client'

/**
 * Task 162 — Booker Sync Activity view (DISTRIBUTOR).
 *
 * User directive: "sync up / sync down ka date and time store ho aur system main
 * upload ho ta k us pr bhi action lia ja sky — kon time pr market hy kon nai".
 *
 * Booker app ab MANUAL sync hai (auto-sync band) — har Sync Up / Sync Down par
 * event portal par log hota hai. Ye page usi log ka admin board hai:
 *
 * - KPIs: team size, kitne booker market me (Sync Up kiya), kitne sirf download
 *   (Sync Down), kitne bilkul inactive — din ke total sync ups/downs
 * - Har booker: pehla Sync Up (market me aane ka time), aakhri Sync Up (aakhri
 *   activity), kitni baar Sync Up, aakhri Sync Down (route download ka time)
 * - Poore din ki chronological timeline (kaun kab kya sync kar raha tha)
 * - Date picker: past days ka review (kal/kis din kaun market me tha)
 *
 * Status rule: IN_MARKET = din me kam az kam 1 Sync Up | DOWNLOADED_ONLY = sirf
 * Sync Down (route liya magar market nahi) | NO_ACTIVITY = app bhi nahi khola.
 *
 * Data: /api/sync/activity?date=YYYY-MM-DD
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Activity, ArrowDownToLine, ArrowUpFromLine, CalendarDays, Clock, Loader2, MinusCircle, RefreshCw, Smartphone, UploadCloud } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { useToast } from '@/hooks/use-toast'
import { useDMS } from '@/lib/dms-store'

interface BookerSyncRow {
  userId: string
  name: string
  phone: string | null
  status: 'IN_MARKET' | 'DOWNLOADED_ONLY' | 'NO_ACTIVITY'
  syncUpCount: number
  syncDownCount: number
  firstSyncUp: string | null
  lastSyncUp: string | null
  lastSyncDown: string | null
  lastEventAt: string | null
  lastKind: string | null
  lastQueueCount: number | null
  lastDeviceInfo: string | null
}

interface TimelineEvent {
  at: string
  userId: string
  userName: string
  kind: string
  source: string
  queueCount: number | null
}

interface SyncActivityData {
  date: string
  dayCode: string
  serverTime: string
  stats: {
    bookers: number
    inMarket: number
    downloadedOnly: number
    noActivity: number
    totalSyncUps: number
    totalSyncDowns: number
  }
  bookers: BookerSyncRow[]
  timeline: TimelineEvent[]
}

type FilterKey = 'all' | 'IN_MARKET' | 'DOWNLOADED_ONLY' | 'NO_ACTIVITY'

const FILTERS: { key: FilterKey; label: string; cls: string; icon: LucideIcon }[] = [
  { key: 'all', label: 'Sab', cls: 'border-slate-600 bg-slate-700', icon: Activity },
  { key: 'IN_MARKET', label: 'Market Me', cls: 'border-emerald-600 bg-emerald-600', icon: UploadCloud },
  { key: 'DOWNLOADED_ONLY', label: 'Sirf Download', cls: 'border-blue-600 bg-blue-600', icon: ArrowDownToLine },
  { key: 'NO_ACTIVITY', label: 'No Activity', cls: 'border-red-600 bg-red-600', icon: MinusCircle },
]

const STATUS_CHIP: Record<string, string> = {
  IN_MARKET: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  DOWNLOADED_ONLY: 'border-blue-200 bg-blue-50 text-blue-700',
  NO_ACTIVITY: 'border-red-200 bg-red-50 text-red-700',
}
const STATUS_TEXT: Record<string, string> = {
  IN_MARKET: 'Market Me',
  DOWNLOADED_ONLY: 'Sirf Download',
  NO_ACTIVITY: 'No Activity',
}

function todayLocal(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Karachi time — bookers sab Karachi me hain, admin ka browser jitna bhi ho */
function fmtKhi(iso: string | null): string {
  if (!iso) return '—'
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))
}

/** "3h 12m pehle" — sirf aaj ki date par meaningful, warna '—' */
function ago(iso: string | null, isToday: boolean): string {
  if (!iso || !isToday) return '—'
  const ms = Date.now() - new Date(iso).getTime()
  if (ms < 0) return 'abhi'
  const m = Math.floor(ms / 60000)
  if (m < 1) return 'abhi'
  if (m < 60) return `${m}m pehle`
  const h = Math.floor(m / 60)
  return `${h}h ${m % 60}m pehle`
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

export function SyncActivityView() {
  const { user } = useDMS()
  const { toast } = useToast()
  const [date, setDate] = useState(todayLocal())
  const [filter, setFilter] = useState<FilterKey>('all')
  const [data, setData] = useState<SyncActivityData | null>(null)
  const [loading, setLoading] = useState(true)

  const isToday = date === todayLocal()

  const load = useCallback(async () => {
    if (!user) return
    setLoading(true)
    try {
      const res = await fetch(`/api/sync/activity?date=${date}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Sync activity load failed')
      setData(json as SyncActivityData)
    } catch (e) {
      toast({ title: 'Sync activity fail', description: e instanceof Error ? e.message : 'Unknown error', variant: 'destructive' })
    } finally {
      setLoading(false)
    }
  }, [user?.id, date]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    load()
  }, [load])

  // Aaj ki date par 60s auto-refresh — live board ki tarah chale (past date par off)
  useEffect(() => {
    if (!isToday) return
    const t = setInterval(() => {
      fetch(`/api/sync/activity?date=${date}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => j && setData(j as SyncActivityData))
        .catch(() => {})
    }, 60_000)
    return () => clearInterval(t)
  }, [isToday, date])

  const rows = useMemo(() => (data?.bookers ?? []).filter((r) => filter === 'all' || r.status === filter), [data, filter])

  const KPIs = data?.stats

  return (
    <div className="h-full flex flex-col gap-3 overflow-y-auto">
      {/* Header */}
      <div className="flex items-center gap-2 flex-wrap shrink-0">
        <div className="flex items-center gap-2 mr-auto">
          <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-violet-600 to-indigo-500 flex items-center justify-center shadow-md shadow-violet-600/25">
            <Activity className="h-5 w-5 text-white" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900 leading-tight">Booker Sync Activity</h1>
            <p className="text-xs text-slate-500">Kaun booker kis time market me hy — Sync Up / Sync Down ka poora record</p>
          </div>
        </div>
        <input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="h-9 rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-700 shadow-sm focus:outline-none focus:ring-2 focus:ring-violet-500/40"
        />
        <Button variant="outline" size="sm" className="h-9 gap-1.5" onClick={load} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </Button>
      </div>

      {/* Manual-sync info banner */}
      <div className="shrink-0 rounded-xl border border-violet-200 bg-violet-50 px-3.5 py-2.5 text-xs text-violet-800">
        <b>Manual sync system:</b> booker apni app ke side panel se <b>Sync Up</b> (orders upload) aur <b>Sync Down</b> (route data download) khud chalata hai — har event yahan time ke sath record hota hai. <b>Market Me</b> = din me Sync Up kiya · <b>Sirf Download</b> = sirf route data liya · <b>No Activity</b> = app nahi khola.
      </div>

      {/* KPI row */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 shrink-0">
        <KPI icon={Activity} label="Team" value={KPIs?.bookers ?? 0} cls="border-slate-200 bg-white text-slate-700" />
        <KPI icon={UploadCloud} label="Market Me" value={KPIs?.inMarket ?? 0} cls="border-emerald-200 bg-emerald-50 text-emerald-700" />
        <KPI icon={ArrowDownToLine} label="Sirf Download" value={KPIs?.downloadedOnly ?? 0} cls="border-blue-200 bg-blue-50 text-blue-700" />
        <KPI icon={MinusCircle} label="No Activity" value={KPIs?.noActivity ?? 0} cls="border-red-200 bg-red-50 text-red-700" />
        <KPI icon={ArrowUpFromLine} label="Sync Ups" value={KPIs?.totalSyncUps ?? 0} cls="border-indigo-200 bg-indigo-50 text-indigo-700" />
        <KPI icon={ArrowDownToLine} label="Sync Downs" value={KPIs?.totalSyncDowns ?? 0} cls="border-sky-200 bg-sky-50 text-sky-700" />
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
        {data && (
          <span className="ml-auto text-[11px] text-slate-400">
            {data.dayCode} · {data.date} {isToday && <span className="font-bold text-violet-600">· live (60s refresh)</span>}
          </span>
        )}
      </div>

      {/* Booker board */}
      <div className="flex-1 min-h-[300px] space-y-3">
        {loading ? (
          <div className="h-full min-h-[200px] flex items-center justify-center bg-white border border-slate-200 rounded-xl text-slate-400 gap-2 text-sm">
            <Loader2 className="h-4 w-4 animate-spin" /> Sync activity load ho rahi hai...
          </div>
        ) : rows.length === 0 ? (
          <div className="h-full min-h-[200px] flex flex-col items-center justify-center bg-white border border-slate-200 rounded-xl text-center px-8 gap-1.5">
            <Activity className="h-7 w-7 text-slate-300" />
            <p className="text-sm text-slate-500">
              {KPIs && KPIs.bookers === 0
                ? 'Team me koi active booker nahi — Field Force page par bookers add karein.'
                : 'Is filter par koi booker nahi mila.'}
            </p>
          </div>
        ) : (
          <Card className="border-slate-200 overflow-hidden">
            <ul>
              {rows.map((r, idx) => (
                <li
                  key={r.userId}
                  className={`flex items-center gap-2.5 px-3.5 py-2.5 text-xs border-t border-slate-50 ${
                    r.status === 'NO_ACTIVITY' ? 'bg-red-50/40' : idx % 2 === 1 ? 'bg-slate-50/50' : ''
                  }`}
                >
                  <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${STATUS_CHIP[r.status]}`}>
                    {STATUS_TEXT[r.status]}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-slate-800 truncate">
                      {r.name}
                      {r.phone && <span className="font-mono text-[10px] text-slate-400 ml-1.5">{r.phone}</span>}
                    </p>
                    <p className="text-[10px] text-slate-400 truncate">
                      {r.syncUpCount > 0 && <>Market me aaye: <b className="text-slate-600">{fmtKhi(r.firstSyncUp)}</b> · </>}
                      {r.lastSyncUp && <>Aakhri Sync Up: <b className="text-slate-600">{fmtKhi(r.lastSyncUp)}</b> · </>}
                      {r.lastSyncDown && <>Aakhri Sync Down: <b className="text-slate-600">{fmtKhi(r.lastSyncDown)}</b> · </>}
                      {r.lastEventAt && <>Aakhri activity: <b className="text-slate-500">{ago(r.lastEventAt, isToday)}</b></>}
                      {!r.lastEventAt && 'Aaj app nahi khuli — koi sync nahi'}
                    </p>
                  </div>
                  {/* Count badges */}
                  <div className="shrink-0 flex items-center gap-1.5">
                    {r.syncUpCount > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10.5px] font-bold text-indigo-700">
                        <ArrowUpFromLine className="h-2.5 w-2.5" /> {r.syncUpCount} up{r.lastQueueCount != null && r.lastKind === 'SYNC_UP' ? ` · ${r.lastQueueCount} records` : ''}
                      </span>
                    )}
                    {r.syncDownCount > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10.5px] font-bold text-sky-700">
                        <ArrowDownToLine className="h-2.5 w-2.5" /> {r.syncDownCount} down
                      </span>
                    )}
                    {r.lastDeviceInfo && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[9.5px] font-medium text-slate-400 max-w-[140px]">
                        <Smartphone className="h-2.5 w-2.5 shrink-0" /> <span className="truncate">{r.lastDeviceInfo}</span>
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>

      {/* Din ki timeline */}
      {data && data.timeline.length > 0 && (
        <Card className="border-slate-200 overflow-hidden shrink-0">
          <div className="flex items-center gap-2 bg-slate-50/95 px-3.5 py-2 border-b border-slate-100">
            <Clock className="h-3.5 w-3.5 text-slate-500" />
            <span className="text-sm font-bold text-slate-800">Aaj ki Timeline</span>
            <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-500">{data.timeline.length} events</span>
          </div>
          <ul className="max-h-[280px] overflow-y-auto">
            {data.timeline.map((e, i) => (
              <li key={`${e.at}-${e.userId}-${i}`} className="flex items-center gap-2 px-3.5 py-1.5 text-xs border-t border-slate-50">
                <span className="font-mono text-[10.5px] text-slate-400 w-11 shrink-0">{fmtKhi(e.at)}</span>
                <span className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[9.5px] font-bold shrink-0 ${
                  e.kind === 'SYNC_UP' ? 'border-indigo-200 bg-indigo-50 text-indigo-700' : 'border-sky-200 bg-sky-50 text-sky-700'
                }`}>
                  {e.kind === 'SYNC_UP' ? <ArrowUpFromLine className="h-2.5 w-2.5" /> : <ArrowDownToLine className="h-2.5 w-2.5" />}
                  {e.kind === 'SYNC_UP' ? 'Sync Up' : 'Sync Down'}
                </span>
                <span className="font-semibold text-slate-700 truncate flex-1">{e.userName}</span>
                {e.queueCount != null && <span className="text-[10px] text-slate-400 shrink-0">{e.queueCount} records</span>}
                {e.source !== 'APP' && <span className="rounded-full border border-slate-200 bg-white px-1.5 text-[9px] text-slate-400 shrink-0">{e.source}</span>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* Past-date hint */}
      {!isToday && data && <p className="shrink-0 text-[11px] text-slate-400 flex items-center gap-1"><CalendarDays className="h-3 w-3" /> Purani date ka review — live auto-refresh sirf aaj ki date par chalta hai.</p>}
    </div>
  )
}
