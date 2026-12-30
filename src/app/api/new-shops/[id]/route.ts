import { db } from '@/lib/db'
import { jsonError, megaBlocked } from '@/lib/dms-scope'
import { requireUser } from '@/lib/api-auth'
import { matchShopCategory, readShopCategories } from '@/lib/dms-settings'

const DAY_CODES = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const

function sanitizeVisitDays(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const days = raw.split(',').map((d) => d.trim().toUpperCase()).filter((d) => (DAY_CODES as readonly string[]).includes(d))
  return Array.from(new Set(days)).join(',')
}

/**
 * Task 85 — NEW SHOP EDIT / APPROVE (admin)
 * PATCH /api/new-shops/[id]
 * Body: { action: 'APPROVE' } | { ...fields }   (userId legacy — IGNORE, identity cookie se)
 * DISTRIBUTOR-only, sirf apne tenant ki shop.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    // Task 95: identity cookie se (body userId IGNORE — IDOR band)
    const auth = await requireUser(req)
    if ('error' in auth) return auth.error
    const user = auth.user
    const mb = megaBlocked(user.role)
    if (mb) return mb
    if (user.role !== 'DISTRIBUTOR' || !user.profile) return jsonError('Only the distributor can approve or edit shops', 403)

    const { id } = await params
    const body = await req.json() as { userId?: string; action?: string } // userId legacy — IGNORE

    const outlet = await db.outlet.findUnique({ where: { id } })
    if (!outlet || outlet.distributorId !== user.profile.id) return jsonError('Shop not found', 404)

    // ---- APPROVE action ----
    if (body.action === 'APPROVE') {
      if (outlet.status === 'APPROVED') return jsonError('This shop is already approved')
      const updated = await db.outlet.update({ where: { id }, data: { status: 'APPROVED' } })
      return Response.json({ outlet: { id: updated.id, code: updated.code, name: updated.name, status: updated.status }, message: 'Shop approved — it now appears in Outlets, route and orders' })
    }

    // ---- Task 170: REJECT action — shop REJECTED + us ke khule (CONFIRMED) orders CANCELLED ----
    // Reject ki hui shop: Outlets/route/orders mein nahi aati, duplicate-guard scan se bhi bahar
    // (uska phone/CNIC/NTN dobara tag ho sakta hai), booker ki app ko Sync Down se pata chalta hai.
    if (body.action === 'REJECT') {
      if (outlet.status === 'REJECTED') return jsonError('This shop is already rejected')
      const cancelled = await db.order.updateMany({
        where: { outletId: id, status: 'CONFIRMED' },
        data: { status: 'CANCELLED' },
      })
      const updated = await db.outlet.update({
        where: { id },
        data: { status: 'REJECTED' },
        select: { id: true, code: true, name: true, status: true },
      })
      return Response.json({
        outlet: updated,
        cancelledOrders: cancelled.count,
        message:
          cancelled.count > 0
            ? `Shop rejected — its ${cancelled.count} open order${cancelled.count > 1 ? 's were' : ' was'} cancelled too`
            : 'Shop rejected — no open order was on this shop',
      })
    }

    // ---- EDIT (fields) — approval se pehle aur baad dono mein allowed ----
    const b = body as {
      name?: string; ownerName?: string; ownerPhone?: string; phone?: string; address?: string
      city?: string; channel?: string; cnic?: string; ntn?: string; creditDays?: number; visitDays?: string
      lat?: number; lng?: number
    }
    const data: Record<string, unknown> = {}
    if (typeof b.name === 'string' && b.name.trim()) data.name = b.name.trim()
    if (typeof b.ownerName === 'string') data.ownerName = b.ownerName.trim() || null
    const phone = typeof b.ownerPhone === 'string' ? b.ownerPhone : typeof b.phone === 'string' ? b.phone : undefined
    if (typeof phone === 'string') data.phone = phone.trim() || null
    if (typeof b.address === 'string') data.address = b.address.trim() || null
    if (typeof b.city === 'string' && b.city.trim()) data.city = b.city.trim()
    // Task 92: channel tenant ki shop-categories list se validate — match to canonical naam,
    // unchanged legacy value (shop ka apna channel) to keep, warna GENERAL fallback
    if (typeof b.channel === 'string' && b.channel.trim()) {
      const list = await readShopCategories(user.profile.id)
      const matched = matchShopCategory(list, b.channel)
      if (matched) data.channel = matched
      else if (b.channel.trim() === outlet.channel) { /* legacy unchanged — chhoro */ }
      else data.channel = 'GENERAL'
    }
    if (typeof b.cnic === 'string') data.cnic = b.cnic.trim() || null
    if (typeof b.ntn === 'string') {
      const ntn = b.ntn.trim() || null
      data.ntn = ntn
      // Filer/Non-Filer auto: NTN likha ho to FILER (admin outlets page se override kar sakta hai)
      if (ntn) data.filerStatus = 'FILER'
    }
    if (b.creditDays != null && Number.isFinite(Number(b.creditDays))) data.creditDays = Math.max(0, Math.round(Number(b.creditDays)))
    const vd = sanitizeVisitDays(b.visitDays)
    if (vd !== undefined) data.visitDays = vd
    if (b.lat != null && Number.isFinite(Number(b.lat)) && Math.abs(Number(b.lat)) <= 90) data.lat = Number(b.lat)
    if (b.lng != null && Number.isFinite(Number(b.lng)) && Math.abs(Number(b.lng)) <= 180) data.lng = Number(b.lng)

    if (Object.keys(data).length === 0) return jsonError('No valid field to edit')

    const updated = await db.outlet.update({ where: { id }, data, select: { id: true, code: true, name: true, status: true } })
    return Response.json({ outlet: updated, message: 'Shop updated' })
  } catch (e) {
    console.error(e)
    return jsonError('Shop update failed', 500)
  }
}
