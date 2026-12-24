import { db } from '@/lib/db'
import { jsonError, megaBlocked } from '@/lib/dms-scope'
import { requireUser, salesmanGuard } from '@/lib/api-auth'
import { karachiDateStr, getPjpSettings, getTenantIdForSalesman } from '@/lib/dms-pjp'
import { dayMatches } from '@/lib/dms-day'

/**
 * Task 144 — Aaj ki Coverage API (booker-wise daily coverage board).
 * GET /api/coverage?date=YYYY-MM-DD(&salesmanId=)
 *
 * Visit Map sirf PJP PLANS dikhata hai — plan tab banta hai jab booker apni app khole.
 * Ye page ASSIGNMENT se chalta hai (Outlet.salesmanId + visitDays) — booker ne app khola
 * ya nahi, aaj uski kaun si shops due hain wo sab nazar aati hain:
 *
 * - visitStatus: VISITED (check-in hua — CHECKED_IN ya COMPLETED) | MISSED (guzar chuki
 *   date par check-in nahi, YA aaj 18:00 Karachi ke baad bhi check-in nahi, YA booker ne
 *   khud MISSED mark kiya) | PENDING (aaj hai, abhi time hai)
 * - orderStatus: us din us shop par kitne non-cancelled bills bane + total amount
 * - fridayOff: Jumma OFF toggle ON + date Friday → route nahi (empty groups)
 *
 * Task 145 — LOCATION LOCK + RED FLAG:
 * - todayGps = us din booker ki sab se pakki location — ORDER-time GPS (Order.orderLat/Lng,
 *   app se order lete waqt) pehle, warna check-in GPS (fallback)
 * - locDistance = todayGps aur shop ke saved pin ke darmiyan meters (haversine)
 * - locMismatch = locDistance > LOC_MISMATCH_M — shop wale ne jagah change kar li / pin ghalat
 *   → admin ko red flag (highlight + "Location Issue" filter) aur "Pin Update" action
 *
 * Scope: DISTRIBUTOR = apni team, SALESMAN = sirf apna, MEGA_ADMIN blocked.
 */

/** Karachi timezone mein is date ka day code (MON..SUN) */
function dayCodeFor(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00+05:00`) // noon — DST/partial-offset safe
  return new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Karachi', weekday: 'short' }).format(d).toUpperCase()
}

/** Karachi abhi kitne baje hain (0-23) — 18:00 missed rule ke liye */
function karachiHourNow(): number {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', hour: 'numeric', hour12: false }).format(new Date()))
}

type VisitStatus = 'VISITED' | 'MISSED' | 'PENDING'

/** Task 145: is se ziada door ka GPS = location mismatch (red flag) — GPS accuracy + gali/chauri margin */
const LOC_MISMATCH_M = 150

/** Haversine distance (meters) — do GPS points ke darmiyan seedhi line ka nahi, globe ka faasla */
function metersBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLng = (b.lng - a.lng) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2
  return Math.round(2 * 6371000 * Math.asin(Math.sqrt(h)))
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url)
    const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(searchParams.get('date') ?? '') ? (searchParams.get('date') as string) : karachiDateStr()

    const auth = await requireUser(req)
    if ('error' in auth) return auth.error
    const user = auth.user
    const mb = megaBlocked(user.role)
    if (mb) return mb

    const sg = salesmanGuard(user, searchParams.get('salesmanId'))
    if ('error' in sg) return sg.error
    const salesmanFilter = sg.value

    // Tenant: DISTRIBUTOR apna profile, SALESMAN parent walk-up
    const tenantId = user.role === 'SALESMAN' ? await getTenantIdForSalesman(user.id) : user.profile?.id ?? null
    if (!tenantId) return jsonError('Distributor profile nahi mila', 404)

    const dayCode = dayCodeFor(dateStr)
    const today = karachiDateStr()
    const start = new Date(`${dateStr}T00:00:00+05:00`)
    const end = new Date(start.getTime() + 24 * 3600 * 1000)

    const pjp = await getPjpSettings(tenantId)
    const fridayOff = pjp.fridayOff && dayCode === 'FRI'

    // Scope salesmen — coverage hamesha assignment-based, plan na bhi ho
    let scopeSalesmanIds: string[]
    if (user.role === 'SALESMAN') {
      scopeSalesmanIds = [user.id]
    } else {
      const profileUser = await db.distributorProfile.findUnique({ where: { id: tenantId } })
      if (!profileUser) return jsonError('Distributor profile nahi mila', 404)
      scopeSalesmanIds = (
        await db.user.findMany({
          where: { role: 'SALESMAN', parentId: profileUser.userId },
          select: { id: true },
        })
      ).map((u) => u.id)
    }
    if (salesmanFilter) scopeSalesmanIds = scopeSalesmanIds.filter((id) => id === salesmanFilter)

    const salesmen = await db.user.findMany({
      where: { id: { in: scopeSalesmanIds } },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    })

    // ---- Assigned outlets (booker + din match) — pjp/today jaisa hi rule ----
    const outlets = await db.outlet.findMany({
      where:
        user.role === 'SALESMAN'
          ? { salesmanId: user.id, isActive: true }
          : salesmanFilter
            ? { distributorId: tenantId, salesmanId: salesmanFilter, isActive: true }
            : { distributorId: tenantId, isActive: true },
      select: { id: true, name: true, code: true, code4: true, channel: true, address: true, lat: true, lng: true, salesmanId: true, visitDays: true },
      orderBy: { code: 'asc' },
    })

    // ---- Us din ke visits (plans booker app khole tab hi bante hain — LEFT JOIN jaisa) ----
    const plans = await db.pJPPlan.findMany({
      where: { date: { gte: start, lt: end }, salesmanId: salesmanFilter ? salesmanFilter : { in: scopeSalesmanIds } },
      select: { salesmanId: true, visits: { select: { outletId: true, status: true, checkInAt: true, checkInLat: true, checkInLng: true } } },
    })
    const visitByOutlet = new Map<string, { status: string; checkInAt: Date | null; checkInLat: number | null; checkInLng: number | null }>()
    for (const p of plans) {
      for (const v of p.visits) {
        // PENDING visit ko baad wala real check-in override kare
        const prev = visitByOutlet.get(v.outletId)
        if (!prev || prev.status === 'PENDING') visitByOutlet.set(v.outletId, v)
      }
    }

    // ---- Us din ke orders (shop ko order bana ya nahi) — orderDate = booking din ----
    const orders = await db.order.findMany({
      where: {
        distributorId: tenantId,
        orderDate: { gte: start, lt: end },
        status: { not: 'CANCELLED' },
        ...(user.role === 'SALESMAN' ? { salesmanId: user.id } : {}),
      },
      // Task 145: orderLat/Lng bhi — order lete waqt ki GPS = aaj ki sab se pakki shop location
      select: { outletId: true, total: true, orderLat: true, orderLng: true, orderDate: true },
    })
    const orderByOutlet = new Map<string, { count: number; amount: number }>()
    for (const o of orders) {
      const cur = orderByOutlet.get(o.outletId) ?? { count: 0, amount: 0 }
      cur.count += 1
      cur.amount += o.total
      orderByOutlet.set(o.outletId, cur)
    }

    // Task 145: aaj ki per-shop GPS — ORDER-time GPS pehle (order lete waqt), warna check-in
    // (visit ho magar order na bana to bhi location mil jaye). Ek din multiple orders = aakhri
    // (orderDate ascending loop — baad wala overwrite karta hai)
    const gpsByOutlet = new Map<string, { lat: number; lng: number; source: 'ORDER' | 'CHECK-IN' }>()
    for (const o of [...orders].sort((a, b) => new Date(a.orderDate).getTime() - new Date(b.orderDate).getTime())) {
      if (o.orderLat != null && o.orderLng != null) {
        gpsByOutlet.set(o.outletId, { lat: o.orderLat, lng: o.orderLng, source: 'ORDER' })
      }
    }
    for (const [outletId, v] of visitByOutlet) {
      if (v.checkInLat != null && v.checkInLng != null && !gpsByOutlet.has(outletId)) {
        gpsByOutlet.set(outletId, { lat: v.checkInLat, lng: v.checkInLng, source: 'CHECK-IN' })
      }
    }

    // ---- Rows + status computation ----
    const hourNow = karachiHourNow()
    const groups = salesmen.map((sm) => {
      const rows = outlets
        .filter((o) => o.salesmanId === sm.id && dayMatches(o.visitDays, dayCode))
        .map((o) => {
          const visit = visitByOutlet.get(o.id)
          let visitStatus: VisitStatus
          if (visit && (visit.status === 'CHECKED_IN' || visit.status === 'COMPLETED')) visitStatus = 'VISITED'
          else if (visit && visit.status === 'MISSED') visitStatus = 'MISSED'
          else if (dateStr < today || (dateStr === today && hourNow >= 18)) visitStatus = 'MISSED'
          else visitStatus = 'PENDING'

          const ord = orderByOutlet.get(o.id) ?? { count: 0, amount: 0 }

          // Task 145: location mismatch — aaj ki GPS vs shop ke saved pin (dono hon to compare)
          const tg = gpsByOutlet.get(o.id)
          const locDistance = tg && o.lat != null && o.lng != null ? metersBetween({ lat: o.lat, lng: o.lng }, tg) : null
          const locMismatch = locDistance != null && locDistance > LOC_MISMATCH_M

          return {
            outletId: o.id,
            name: o.name,
            code: o.code,
            code4: o.code4,
            channel: o.channel,
            address: o.address,
            lat: o.lat,
            lng: o.lng,
            visitStatus,
            dbStatus: visit?.status ?? null,
            checkInAt: visit?.checkInAt ? new Date(visit.checkInAt).toISOString() : null,
            hasGps: visit?.checkInLat != null && visit?.checkInLng != null,
            todayGpsLat: tg?.lat ?? null,
            todayGpsLng: tg?.lng ?? null,
            todayGpsSource: tg?.source ?? null,
            locDistance,
            locMismatch,
            orderCount: ord.count,
            orderAmount: Math.round(ord.amount * 100) / 100,
          }
        })

      const visited = rows.filter((r) => r.visitStatus === 'VISITED').length
      const missed = rows.filter((r) => r.visitStatus === 'MISSED').length
      const pending = rows.filter((r) => r.visitStatus === 'PENDING').length
      const withOrder = rows.filter((r) => r.orderCount > 0).length
      const noOrder = visited - rows.filter((r) => r.visitStatus === 'VISITED' && r.orderCount > 0).length
      const orderAmount = rows.reduce((s, r) => s + r.orderAmount, 0)

      return {
        salesmanId: sm.id,
        salesmanName: sm.name,
        rows,
        stats: {
          assigned: rows.length,
          visited,
          missed,
          pending,
          withOrder,
          noOrder: Math.max(0, noOrder),
          orderAmount: Math.round(orderAmount * 100) / 100,
          coveragePct: rows.length > 0 ? Math.round((visited / rows.length) * 100) : 0,
        },
      }
    })

    // Salesmen jin ke paas assigned shops hain magar team list mein nahi (edge: filter)
    const gstats = groups.reduce(
      (acc, g) => ({
        assigned: acc.assigned + g.stats.assigned,
        visited: acc.visited + g.stats.visited,
        missed: acc.missed + g.stats.missed,
        pending: acc.pending + g.stats.pending,
        withOrder: acc.withOrder + g.stats.withOrder,
        noOrder: acc.noOrder + g.stats.noOrder,
        orderAmount: Math.round((acc.orderAmount + g.stats.orderAmount) * 100) / 100,
      }),
      { assigned: 0, visited: 0, missed: 0, pending: 0, withOrder: 0, noOrder: 0, orderAmount: 0 },
    )

    return Response.json({
      date: dateStr,
      dayCode,
      fridayOff,
      groups: groups.filter((g) => g.stats.assigned > 0 || g.rows.length > 0),
      stats: {
        ...gstats,
        coveragePct: gstats.assigned > 0 ? Math.round((gstats.visited / gstats.assigned) * 100) : 0,
      },
    })
  } catch (e) {
    console.error(e)
    return jsonError('Coverage load failed', 500)
  }
}
