import { db } from '@/lib/db'
import { jsonError } from '@/lib/dms-scope'
import { requireUser } from '@/lib/api-auth'
import { getTenantIdForSalesman } from '@/lib/dms-pjp'

/**
 * Task 162 — BOOKER SYNC EVENT LOG (manual sync system ka hissa).
 * POST /api/sync/log   { kind: 'SYNC_UP' | 'SYNC_DOWN', queueCount?, deviceInfo? }
 *
 * Booker app ab MANUAL sync hai (auto-sync band) — jab booker side panel se
 * "Sync Up" (apne offline orders/visits/recoveries upload) ya "Sync Down"
 * (route/shops/stock download) chalata hai to app ye call kar ke event log karti hai
 * ta ke admin portal par "Booker Sync Activity" page se dekh sake:
 * kon booker kis time market me hy (sync up) aur kis ne route data liya (sync down).
 *
 * SYNC_DOWN server-side bhi auto-log hota hai (/api/sync/down successful call par,
 * source=SERVER) — app ka yeh call duplicate na lage us ke liye admin UI events ko
 * 30 second ke window me merge kar deta hai.
 *
 * Auth: signed cookie (requireUser), SALESMAN-only. Koi body userId IDOR nahi —
 * identity hamesha cookie se.
 */
export async function POST(req: Request) {
  try {
    const auth = await requireUser(req)
    if ('error' in auth) return auth.error
    const user = auth.user
    if (user.role !== 'SALESMAN') return jsonError('Sync log is available for order bookers only', 403)

    const tenantId = await getTenantIdForSalesman(user.id)
    if (!tenantId) return jsonError('You are not attached to any distributor', 403)

    let body: { kind?: string; queueCount?: number; deviceInfo?: string }
    try {
      body = await req.json()
    } catch {
      return jsonError('Invalid JSON body', 400)
    }

    const kind = body?.kind
    if (kind !== 'SYNC_UP' && kind !== 'SYNC_DOWN') {
      return jsonError("kind must be 'SYNC_UP' or 'SYNC_DOWN'", 400)
    }

    // queueCount — optional positive int (outbox pending count sync up par)
    let queueCount: number | null = null
    if (body.queueCount != null) {
      const n = Number(body.queueCount)
      if (!Number.isFinite(n) || n < 0 || n > 100000) return jsonError('queueCount must be a number between 0 and 100000', 400)
      queueCount = Math.floor(n)
    }

    // deviceInfo — best-effort 200 chars (app version / platform)
    const deviceInfo = typeof body.deviceInfo === 'string' ? body.deviceInfo.slice(0, 200) : null

    const row = await db.bookerSyncLog.create({
      data: {
        userId: user.id,
        distributorId: tenantId,
        kind,
        source: 'APP',
        queueCount,
        deviceInfo,
      },
      select: { id: true, createdAt: true },
    })

    return Response.json({ ok: true, id: row.id, loggedAt: new Date(row.createdAt).toISOString() })
  } catch (e) {
    console.error(e)
    return jsonError('Sync log failed', 500)
  }
}
