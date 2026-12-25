import { db } from '@/lib/db'
import { jsonError, megaBlocked } from '@/lib/dms-scope'
import { requireUser } from '@/lib/api-auth'
import { karachiDayBounds } from '@/lib/dms-pjp'

/**
 * Task 154 — Mobile app ka "Mark Visit" server par record (orderbooker app).
 * POST /api/visits/mark  { outletId, lat?, lng?, markedAt? }
 *
 * Booker ke phone par "Mark Visit" (order/recovery ke bagair sirf visit) pehle sirf
 * device ki daylog mein rehta tha — admin ki coverage/visit reports kabhi dekh nahi
 * sakti theen. Ye endpoint wahi visit PJP-plan system mein CHECKED_IN kar deta hai,
 * jis se Task 144 coverage board + visit map par wo shop VISITED dikhti hai.
 *
 * - PJPPlan get-or-create aaj ke Karachi din ka (pjp/today jaisa hi)
 * - Visit row get-or-create (off-route shop ho to bhi — CHECKED_IN history survive karti hai,
 *   pjp/today sync sirf PENDING stale rows hata hai)
 * - PENDING → CHECKED_IN (checkInAt + GPS); CHECKED_IN re-mark → GPS sirf tab bhare jab khali ho
 *   (pehla check-in time qaim rehta hai); COMPLETED → no-op
 * - markedAt (app ka local time, ISO) offline queue late-upload par sahi din mein girta hai —
 *   48h se purana ya future ho to server time chalega
 * - Idempotent: insert sirf jab visit row na ho (get-or-create), retry se duplicate nahi banta
 * - GPS optional hai — na mile to bhi visit record hota hai (proof location best-effort)
 */
export async function POST(req: Request) {
  try {
    const auth = await requireUser(req)
    if ('error' in auth) return auth.error
    const user = auth.user
    const mb = megaBlocked(user.role)
    if (mb) return mb
    if (user.role !== 'SALESMAN') return jsonError('Sirf order booker visit mark kar sakta hai', 403)

    const body = (await req.json().catch(() => null)) as {
      outletId?: string
      lat?: number | null
      lng?: number | null
      markedAt?: string
    } | null
    const outletId = body?.outletId
    if (!outletId || typeof outletId !== 'string') return jsonError('outletId zaroori hai', 400)
    const lat = typeof body?.lat === 'number' && Number.isFinite(body.lat) ? body.lat : null
    const lng = typeof body?.lng === 'number' && Number.isFinite(body.lng) ? body.lng : null

    // markedAt: app offline mark karke raat ko upload kare to sahi din ke plan mein gire
    let marked = new Date()
    if (body?.markedAt) {
      const m = new Date(body.markedAt)
      const ageH = (Date.now() - m.getTime()) / 3600000
      if (!Number.isNaN(m.getTime()) && ageH <= 48 && ageH >= -0.5) marked = m
    }

    // Shop booker ki hi ho — cross-booker visit injection band
    const outlet = await db.outlet.findUnique({ where: { id: outletId }, select: { id: true, name: true, salesmanId: true, isActive: true } })
    if (!outlet || !outlet.isActive) return jsonError('Shop nahi mili', 404)
    if (outlet.salesmanId !== user.id) return jsonError('Ye shop aap ki route mein nahi hai', 403)

    const { start, end } = karachiDayBounds(marked)
    let plan = await db.pJPPlan.findFirst({ where: { salesmanId: user.id, date: { gte: start, lt: end } } })
    if (!plan) plan = await db.pJPPlan.create({ data: { salesmanId: user.id, date: start, status: 'PLANNED' } })

    let visit = await db.visit.findFirst({ where: { planId: plan.id, outletId } })
    if (!visit) {
      visit = await db.visit.create({
        data: { planId: plan.id, outletId, sequence: 9999, status: 'CHECKED_IN', checkInAt: marked, checkInLat: lat, checkInLng: lng },
      })
    } else if (visit.status === 'PENDING') {
      visit = await db.visit.update({
        where: { id: visit.id },
        data: { status: 'CHECKED_IN', checkInAt: marked, checkInLat: lat, checkInLng: lng },
      })
    } else if (visit.status === 'CHECKED_IN' && visit.checkInLat == null && visit.checkInLng == null && lat != null && lng != null) {
      // dobara mark — pehla check-in time qaim, sirf khali GPS bhare
      visit = await db.visit.update({ where: { id: visit.id }, data: { checkInLat: lat, checkInLng: lng } })
    }
    // COMPLETED → already visited, no-op

    return Response.json({ ok: true, visitId: visit.id, status: visit.status, outlet: outlet.name })
  } catch (e) {
    console.error(e)
    return jsonError('Visit mark failed', 500)
  }
}
