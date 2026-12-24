import { db } from '@/lib/db'
import { jsonError, megaBlocked } from '@/lib/dms-scope'
import { requireUser } from '@/lib/api-auth'

/**
 * Task 144 — Shops Map API.
 * GET /api/shops-map?salesmanId=
 *
 * Sab shops ki locations (Visit Map sirf aaj ke visits ka context hai; ye page pure
 * geography + GPS pin health ka hai — date se farq nahi padta):
 * - DISTRIBUTOR: apni saari shops (GPS pinned + unpinned dono — unpinned list me
 *   "pin karo" hint ke liye zaroori hain)
 * - SALESMAN: sirf apni assigned shops
 * - MEGA_ADMIN: blocked (business data lock)
 *
 * Response: salesmen[] (booker filter + color mapping ke liye) + shops[] (har shop
 * lat/lng null ho sakti hai) + stats { total, pinned, unpinned, bookers }
 */
export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url)

    const auth = await requireUser(req)
    if ('error' in auth) return auth.error
    const user = auth.user
    const mb = megaBlocked(user.role)
    if (mb) return mb

    // Task 95: SALESMAN hamesha apna data — doosre booker ka filter 403
    let salesmanFilter: string | null = null
    if (user.role === 'SALESMAN') {
      const reqId = searchParams.get('salesmanId')
      if (reqId && reqId !== user.id) return jsonError('You can only view your own data', 403)
      salesmanFilter = user.id
    } else {
      salesmanFilter = searchParams.get('salesmanId')
    }

    // Bookers list (color legend + filter) — DISTRIBUTOR ki team, SALESMAN khud
    let salesmen: { id: string; name: string }[]
    let shopWhere: Record<string, unknown>
    if (user.role === 'SALESMAN') {
      salesmen = [{ id: user.id, name: user.name }]
      shopWhere = { salesmanId: user.id }
    } else {
      if (!user.profile) return jsonError('Distributor profile nahi mila', 404)
      const profileUser = await db.distributorProfile.findUnique({ where: { id: user.profile.id } })
      if (!profileUser) return jsonError('Distributor profile nahi mila', 404)
      salesmen = await db.user.findMany({
        where: { role: 'SALESMAN', parentId: profileUser.userId },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      })
      shopWhere = salesmanFilter
        ? { distributorId: user.profile.id, salesmanId: salesmanFilter }
        : { distributorId: user.profile.id }
    }

    // Saari shops — unpinned bhi (unpinned ko map par pin nahi ban sakta, magar list +
    // "GPS missing" KPI ke liye chahiye). PENDING (booker-tagged, approval ka intezar)
    // shops bhi shamil — map par dikhna theek hai, status se chhupana user ko confuse karta.
    const shops = await db.outlet.findMany({
      where: shopWhere,
      select: {
        id: true,
        name: true,
        code: true,
        code4: true,
        channel: true,
        address: true,
        lat: true,
        lng: true,
        salesmanId: true,
        salesman: { select: { name: true } },
        isActive: true,
        visitDays: true,
      },
      orderBy: { name: 'asc' },
    })

    const rows = shops.map((o) => ({
      id: o.id,
      name: o.name,
      code: o.code,
      code4: o.code4,
      channel: o.channel,
      address: o.address,
      lat: o.lat,
      lng: o.lng,
      salesmanId: o.salesmanId,
      salesmanName: o.salesman?.name ?? null,
      isActive: o.isActive,
      visitDays: o.visitDays,
    }))

    const pinned = rows.filter((o) => o.lat != null && o.lng != null).length

    return Response.json({
      salesmen,
      shops: rows,
      stats: { total: rows.length, pinned, unpinned: rows.length - pinned, bookers: salesmen.length },
    })
  } catch (e) {
    console.error(e)
    return jsonError('Shops map load failed', 500)
  }
}
