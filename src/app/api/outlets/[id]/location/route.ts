import { db } from '@/lib/db'
import { jsonError } from '@/lib/dms-scope'
import { requireUser, tenantMismatch } from '@/lib/api-auth'
import { audit } from '@/lib/audit'

/**
 * Task 145 — LOCATION UPDATE (ADMIN-ONLY rasta) — locked shop location ka SINGLE unlock rasta.
 *
 * Rule: shop ki location ek dafa set = LOCKED. Booker kabhi nahi badal sakta (edit dialog ka
 * capture band, PATCH guard, auto-backfill sirf KHALI shops par). Jab shop wale ne jagah
 * change kar li ya import wali location ghalat thi, to ADMIN is endpoint se location update
 * karta hai — booker ki AAJ KI order-time GPS (Order.orderLat/Lng — app se order lete waqt)
 * ya check-in GPS ke sath (Aaj ki Coverage page se).
 *
 * POST /api/outlets/[id]/location
 * Body: { lat, lng, source?: 'ORDER' | 'CHECK-IN', date?: 'YYYY-MM-DD' }
 * - SALESMAN = 403 (sirf Distributor) — tenant scope enforced
 * - Audit log har change par (purana → naya, source, date)
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireUser(req)
    if ('error' in auth) return auth.error
    const me = auth.user
    if (me.role === 'SALESMAN') return jsonError('Shop ki location update sirf Distributor kar sakta hai', 403)

    const { id } = await params
    const body = await req.json()
    const { lat, lng, source, date } = body as { lat?: number; lng?: number; source?: string; date?: string }

    const latN = Number(lat)
    const lngN = Number(lng)
    if (!Number.isFinite(latN) || !Number.isFinite(lngN) || Math.abs(latN) > 90 || Math.abs(lngN) > 180) {
      return jsonError('Valid Lat/Lng chahiye (decimal, jaise 28.4212 / 70.2985)', 400)
    }

    const existing = await db.outlet.findUnique({ where: { id }, select: { id: true, name: true, code: true, lat: true, lng: true, distributorId: true } })
    if (!existing) return jsonError('Outlet not found', 404)
    const tm = await tenantMismatch(me, existing.distributorId)
    if (tm) return tm

    const latR = Math.round(latN * 1e6) / 1e6
    const lngR = Math.round(lngN * 1e6) / 1e6

    const outlet = await db.outlet.update({
      where: { id },
      data: { lat: latR, lng: lngR },
    })

    await audit(
      { id: me.id, name: me.name, role: me.role, tenantId: me.profile?.id ?? null },
      'SHOP_LOCATION_UPDATE',
      {
        req,
        entity: 'Outlet',
        entityId: `${existing.code} ${existing.name}`,
        detail: `Location update: ${existing.lat != null ? `${existing.lat}, ${existing.lng}` : 'no pin'} → ${latR}, ${lngR} (booker ${source === 'CHECK-IN' ? 'check-in' : 'order-time'} GPS${date ? `, ${date}` : ', aaj'})`,
      },
    )

    return Response.json({
      outlet: { id: outlet.id, lat: outlet.lat, lng: outlet.lng },
      oldLat: existing.lat,
      oldLng: existing.lng,
    })
  } catch (e) {
    console.error(e)
    return jsonError('Location update failed', 500)
  }
}
