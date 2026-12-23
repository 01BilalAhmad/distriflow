import { db } from '@/lib/db'
import { jsonError } from '@/lib/dms-scope'
import { requireUser, tenantMismatch } from '@/lib/api-auth'

/** Visit check-in / check-out with GPS coordinates */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    // Task 95: identity cookie se (pehle bilkul unauthenticated tha)
    const auth = await requireUser(req)
    if ('error' in auth) return auth.error
    const user = auth.user

    const { id } = await params
    const body = await req.json()
    const { action, lat, lng, notes } = body

    const visit = await db.visit.findUnique({
      where: { id },
      include: { plan: true, outlet: { select: { id: true, distributorId: true, salesmanId: true, lat: true, lng: true } } },
    })
    if (!visit) return jsonError('Visit not found', 404)

    // Task 95: ownership — SALESMAN apni plan ki visit (assigned + PJP-planned shops dono);
    // baqi roles outlet ke distributor se tenant check
    if (user.role === 'SALESMAN') {
      if (visit.plan.salesmanId !== user.id) return jsonError('Yeh visit aap ki route ka nahi hai', 403)
    } else {
      const tm = await tenantMismatch(user, visit.outlet.distributorId)
      if (tm) return tm
    }

    if (action === 'CHECK_IN') {
      if (visit.status !== 'PENDING') return jsonError('Visit already started hai')
      const now = new Date()
      const latN = lat != null && Number.isFinite(Number(lat)) ? Number(lat) : null
      const lngN = lng != null && Number.isFinite(Number(lng)) ? Number(lng) : null
      await db.visit.update({
        where: { id },
        data: { status: 'CHECKED_IN', checkInAt: now, checkInLat: latN, checkInLng: lngN },
      })
      // Task 143-d: dukaan ki apni location DB mein nahi thi to booker ki pehli check-in GPS se
      // OUTLET ki location auto-backfill — map par shop ka pin khud banta jayega (no manual work)
      if (latN != null && lngN != null && visit.outlet.lat == null && visit.outlet.lng == null) {
        await db.outlet.update({ where: { id: visit.outlet.id }, data: { lat: latN, lng: lngN } })
      }
      await db.pJPPlan.update({ where: { id: visit.planId }, data: { status: 'IN_PROGRESS' } })
      return Response.json({ status: 'CHECKED_IN', checkInAt: now.toISOString() })
    }

    if (action === 'CHECK_OUT') {
      if (visit.status !== 'CHECKED_IN') return jsonError('Pehle check-in karein')
      await db.visit.update({
        where: { id },
        data: { status: 'COMPLETED', checkOutAt: new Date(), notes: notes ?? visit.notes },
      })

      // if all visits completed, mark plan completed
      const remaining = await db.visit.count({ where: { planId: visit.planId, status: { in: ['PENDING', 'CHECKED_IN'] } } })
      if (remaining === 0) {
        await db.pJPPlan.update({ where: { id: visit.planId }, data: { status: 'COMPLETED' } })
      }
      return Response.json({ status: 'COMPLETED' })
    }

    return jsonError('Unknown action')
  } catch (e) {
    console.error(e)
    return jsonError('Visit action failed', 500)
  }
}
