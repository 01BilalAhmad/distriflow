import { db } from '@/lib/db'
import { jsonError, megaBlocked } from '@/lib/dms-scope'
import { requireUser } from '@/lib/api-auth'
import { karachiDateStr } from '@/lib/dms-pjp'

/**
 * Task 162 — BOOKER SYNC ACTIVITY API (admin board: kon market me hy, kon nai).
 * GET /api/sync/activity?date=YYYY-MM-DD
 *
 * User directive: "sync up / sync down ka date and time store ho aur system main
 * upload ho ta k us pr bhi action lia ja sky — kon time pr market hy kon nai".
 *
 * Booker app (manual sync) har Sync Up / Sync Down par event likhti hai:
 *   - SYNC_UP   = offline orders/visits/recoveries upload hue (booker market me hy)
 *   - SYNC_DOWN = route/shops/stock ka fresh data download (din ka start / refresh)
 * /api/sync/down par server khud bhi SYNC_DOWN log karta hai (source=SERVER).
 *
 * Ye API ek din ke liye har booker ka aggregate deti hai:
 *   - firstSyncUp / lastSyncUp / syncUpCount  (market timing)
 *   - lastSyncDown (route download time)
 *   - status: IN_MARKET | DOWNLOADED_ONLY | NO_ACTIVITY
 *   - poora din ka chronological timeline (queueCount ke sath)
 *
 * Near-duplicate merge: app ka apna log + server ka auto-log 30 second ke window me
 * aa sakte hain — same user+kind 30s ke andar = 1 event (pehla time qaim, sources merge).
 *
 * Scope: DISTRIBUTOR-only (apni team), MEGA_ADMIN blocked, SALESMAN blocked.
 */

/** Karachi timezone mein is date ka day code (MON..SUN) */
function dayCodeFor(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00+05:00`) // noon — DST/partial-offset safe
  return new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Karachi', weekday: 'short' }).format(d).toUpperCase()
}

/** 30 second — APP + SERVER double-log merge window */
const DEDUPE_WINDOW_MS = 30_000

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url)
    const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(searchParams.get('date') ?? '') ? (searchParams.get('date') as string) : karachiDateStr()

    const auth = await requireUser(req)
    if ('error' in auth) return auth.error
    const user = auth.user
    const mb = megaBlocked(user.role)
    if (mb) return mb
    if (user.role !== 'DISTRIBUTOR') return jsonError('Sync activity board is for distributors only', 403)

    const tenantId = user.profile?.id
    if (!tenantId) return jsonError('Distributor profile nahi mila', 404)

    const profileUser = await db.distributorProfile.findUnique({ where: { id: tenantId } })
    if (!profileUser) return jsonError('Distributor profile nahi mila', 404)

    // Team = is distributor ke direct SALESMAN children (coverage page jaisa hi scope)
    const bookers = await db.user.findMany({
      where: { role: 'SALESMAN', parentId: profileUser.userId, isActive: true },
      select: { id: true, name: true, phone: true, createdAt: true },
      orderBy: { name: 'asc' },
    })

    const start = new Date(`${dateStr}T00:00:00+05:00`)
    const end = new Date(start.getTime() + 24 * 3600 * 1000)

    // Din ke saare events (team scope distributorId se double-guarded)
    const events = await db.bookerSyncLog.findMany({
      where: { distributorId: tenantId, createdAt: { gte: start, lt: end } },
      select: {
        id: true, userId: true, kind: true, source: true, queueCount: true, deviceInfo: true, createdAt: true,
      },
      orderBy: { createdAt: 'asc' },
    })

    // Near-duplicate merge (30s window, same user+kind) — chronological scan
    type Ev = { userId: string; kind: string; source: string; queueCount: number | null; deviceInfo: string | null; at: Date }
    const merged: Ev[] = []
    for (const e of events) {
      const prev = merged[merged.length - 1]
      if (
        prev &&
        prev.userId === e.userId &&
        prev.kind === e.kind &&
        new Date(e.createdAt).getTime() - new Date(prev.at).getTime() <= DEDUPE_WINDOW_MS
      ) {
        // merge — pehla time qaim (pehli call asli sync time hy), sources + queue info join
        if (prev.source !== e.source) prev.source = 'APP+SERVER'
        if (prev.queueCount == null && e.queueCount != null) prev.queueCount = e.queueCount
        if (!prev.deviceInfo && e.deviceInfo) prev.deviceInfo = e.deviceInfo
        continue
      }
      merged.push({
        userId: e.userId,
        kind: e.kind,
        source: e.source,
        queueCount: e.queueCount,
        deviceInfo: e.deviceInfo,
        at: new Date(e.createdAt),
      })
    }

    // Per-booker aggregate
    const byUser = new Map<string, Ev[]>()
    for (const e of merged) {
      const list = byUser.get(e.userId) ?? []
      list.push(e)
      byUser.set(e.userId, list)
    }

    const ups = (list: Ev[]) => list.filter((e) => e.kind === 'SYNC_UP')
    const downs = (list: Ev[]) => list.filter((e) => e.kind === 'SYNC_DOWN')

    const bookerRows = bookers.map((b) => {
      const list = byUser.get(b.id) ?? []
      const upList = ups(list)
      const downList = downs(list)
      const lastEvent = list.length ? list[list.length - 1] : null
      const status = upList.length > 0 ? 'IN_MARKET' : downList.length > 0 ? 'DOWNLOADED_ONLY' : 'NO_ACTIVITY'
      return {
        userId: b.id,
        name: b.name,
        phone: b.phone,
        status,
        syncUpCount: upList.length,
        syncDownCount: downList.length,
        firstSyncUp: upList.length ? upList[0].at.toISOString() : null,
        lastSyncUp: upList.length ? upList[upList.length - 1].at.toISOString() : null,
        lastSyncDown: downList.length ? downList[downList.length - 1].at.toISOString() : null,
        lastEventAt: lastEvent ? lastEvent.at.toISOString() : null,
        lastKind: lastEvent ? lastEvent.kind : null,
        lastQueueCount: lastEvent ? lastEvent.queueCount : null,
        lastDeviceInfo: lastEvent ? lastEvent.deviceInfo : null,
      }
    })

    const inMarket = bookerRows.filter((r) => r.status === 'IN_MARKET').length
    const downloadedOnly = bookerRows.filter((r) => r.status === 'DOWNLOADED_ONLY').length
    const noActivity = bookerRows.filter((r) => r.status === 'NO_ACTIVITY').length

    // Poore din ki timeline (chronological) — cap 500 (gyarah event types, spam-safe)
    const timeline = merged.slice(-500).map((e) => {
      const b = bookers.find((x) => x.id === e.userId)
      return {
        at: e.at.toISOString(),
        userId: e.userId,
        userName: b?.name ?? 'Unknown',
        kind: e.kind,
        source: e.source,
        queueCount: e.queueCount,
      }
    })

    return Response.json({
      date: dateStr,
      dayCode: dayCodeFor(dateStr),
      serverTime: new Date().toISOString(),
      stats: {
        bookers: bookerRows.length,
        inMarket,
        downloadedOnly,
        noActivity,
        totalSyncUps: bookerRows.reduce((s, r) => s + r.syncUpCount, 0),
        totalSyncDowns: bookerRows.reduce((s, r) => s + r.syncDownCount, 0),
      },
      bookers: bookerRows,
      timeline,
    })
  } catch (e) {
    console.error(e)
    return jsonError('Sync activity load failed', 500)
  }
}
