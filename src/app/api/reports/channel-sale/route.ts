import { db } from '@/lib/db'
import { jsonError, megaBlocked } from '@/lib/dms-scope'
import { requireUser } from '@/lib/api-auth'
import { parseRange, cityWhere, r2 } from '@/lib/reports-kit-server'
import { readShopCategories } from '@/lib/dms-settings'

// ============================================================
// Task 159 — CHANNEL WISE SALE REPORT (shop channel select + booker performance)
// User: "AK report aysi bhi bnao Jahan ya wali report aye or chennels wise bhi bnao
// jis main hm shop chennel select kr k usi specific category ki sales ko dykh skin
// jysy retail lmt wholesale etc" (+ screenshot: booker-wise table — Total Call,
// Prod Call, %Prod Call, Drop Size, SKU/Bill, Retail/Wholesale Booking-Execution,
// Channel wise Contribution %)
//
// Jawab teen hissa:
//   1) CHANNEL SUMMARY — har shop channel (Task 92 categories: KIRYANA/WHOLESALE/
//      RETAIL...) ka apna hisaab: active shops, jin ne order diya, STRIKE RATE,
//      bills, Qty (Ctn), Booked → Executed → Exec% → Approved Returns → NET,
//      avg/shop, share %.
//   2) BOOKER PERFORMANCE (screenshot jaisa) — per booker: Prod Outlet %, Total
//      Calls (PJP visits — CHECKED_IN/COMPLETED), Prod Calls (bills), % Prod Call,
//      Drop Size (avg executed bill value), Qty (Ctn), SKU/Bill (avg distinct SKUs
//      per bill), per-channel BOOKING/EXECUTION columns + total + channel-wise
//      contribution % badges.
//   3) SHOP-WISE DETAIL — selected channels ki shops: location (city + area) +
//      booker + channel + booked/executed/returns/net.
//
// Definitions (reports convention):
//   Booked   = Σ(order lineTotal − tradeOfferAmt) non-cancelled orders (Task 66)
//   Executed = wohi rakam sirf DELIVERED / PARTIALLY_DELIVERED orders (Task 149)
//   NET      = Booked − Approved Returns (clamp nahi — returns > sale asli haqeeqat)
//   Channel  = order.channel (booking waqt ka snapshot); returns outlet.channel se;
//     strike denominator = outlet.channel ke active shops (Task 92 categories).
// ============================================================

const MATRIX_CAP = 4 // booker matrix channel columns (Booking+Execution per channel) — baaqi "Doosre"
const SHOP_CAP = 2000

export async function GET(req: Request) {
  try {
    const url = new URL(req.url)
    const auth = await requireUser(req)
    if ('error' in auth) return auth.error
    const user = auth.user
    const mb = megaBlocked(user.role)
    if (mb) return mb
    if (user.role !== 'DISTRIBUTOR') return jsonError('Reports sirf distributor account ke liye hain', 403)
    if (!user.profile) return jsonError('Distributor profile not found', 404)
    const profileId = user.profile.id
    const { from, to } = parseRange(url)
    const city = url.searchParams.get('city') || undefined
    const bookerId = url.searchParams.get('bookerId') || undefined
    const selChannels = (url.searchParams.get('channels') || '').split(',').map((s) => s.trim()).filter(Boolean)

    const empty = () => Response.json({
      range: { from: from.toISOString(), to: to.toISOString() },
      summary: { activeShops: 0, shopsServed: 0, strike: 0, booked: 0, executed: 0, execPct: 0, returns: 0, net: 0, bills: 0, dropSize: 0, skuPerBill: 0 },
      channelRows: [], matrixChannels: [], matrixHasOthers: false, bookerRows: [], shopRows: [],
    })

    // ---- tenant channels (Task 92 categories + jo asal shops par hain) ----
    const [catList, channelGroups] = await Promise.all([
      readShopCategories(profileId),
      db.outlet.groupBy({ by: ['channel'], where: { distributorId: profileId }, _count: true }),
    ])
    const tenantChannels = [...new Set([...catList, ...channelGroups.map((g) => g.channel)])].filter(Boolean).sort()
    const chSet = new Set(tenantChannels)
    const sel = selChannels.length > 0 ? selChannels.filter((c) => chSet.has(c)) : tenantChannels
    if (sel.length === 0) return empty()
    const selSet = new Set(sel)

    // ---- orders (period + city scope) — channel/booker filter memory mein ----
    const orders = await db.order.findMany({
      where: {
        distributorId: profileId,
        orderDate: { gte: from, lte: to },
        status: { not: 'CANCELLED' },
        outlet: cityWhere(city),
      },
      select: {
        id: true, channel: true, status: true, salesmanId: true,
        salesman: { select: { name: true } },
        outlet: {
          select: {
            id: true, name: true, code: true, city: true, address: true, channel: true,
            salesman: { select: { id: true, name: true } },
          },
        },
        items: { select: { productId: true, qty: true, freeQty: true, lineTotal: true, tradeOfferAmt: true } },
      },
    })

    // ---- approved returns (period + city) — channel outlet.channel se ----
    const returns = await db.saleReturn.findMany({
      where: { outlet: { distributorId: profileId, ...cityWhere(city) }, status: 'APPROVED', createdAt: { gte: from, lte: to } },
      select: { outletId: true, items: { select: { productId: true, value: true } }, outlet: { select: { id: true, channel: true } } },
    })

    // ---- products UPC (carton conversion) ----
    const products = await db.product.findMany({
      where: { distributorId: profileId },
      select: { id: true, unitsPerCarton: true },
    })
    const upc = new Map(products.map((p) => [p.id, Math.max(1, p.unitsPerCarton || 1)]))

    // ---- active shops: total + per channel (+ per booker assigned) ----
    const [activeShops, activeByChannel, activeByBooker] = await Promise.all([
      db.outlet.count({ where: { distributorId: profileId, isActive: true, ...cityWhere(city) } }),
      db.outlet.groupBy({ by: ['channel'], where: { distributorId: profileId, isActive: true, ...cityWhere(city) }, _count: true }),
      db.outlet.groupBy({ by: ['salesmanId'], where: { distributorId: profileId, isActive: true, ...cityWhere(city) }, _count: true }),
    ])
    const activeCh = new Map(activeByChannel.map((g) => [g.channel, g._count]))
    const activeBk = new Map(activeByBooker.map((g) => [g.salesmanId ?? '', g._count]))

    // ---- visits (Total Calls — PJP plans in period, actual visits: CHECKED_IN/COMPLETED) ----
    const dist = await db.distributorProfile.findUnique({ where: { id: profileId }, select: { userId: true } })
    const callsByBooker = new Map<string, number>()
    if (dist) {
      const plans = await db.pJPPlan.findMany({
        where: {
          date: { gte: from, lte: to },
          salesman: { parentId: dist.userId, ...(bookerId ? { id: bookerId } : {}) },
        },
        select: {
          salesmanId: true,
          visits: { where: { outlet: cityWhere(city), status: { in: ['CHECKED_IN', 'COMPLETED'] } }, select: { id: true } },
        },
      })
      for (const p of plans) callsByBooker.set(p.salesmanId, (callsByBooker.get(p.salesmanId) ?? 0) + p.visits.length)
    }

    // ---- aggregate (ek pass — booked/executed/qtyPcs/qtyCtn/skuDistinct sab) ----
    type ChAgg = { booked: number; executed: number; returns: number; qtyCtn: number; bills: number; shops: Set<string> }
    const chAgg = new Map<string, ChAgg>()
    for (const c of sel) chAgg.set(c, { booked: 0, executed: 0, returns: 0, qtyCtn: 0, bills: 0, shops: new Set() })

    type BkAgg = {
      name: string; calls: number; bills: number; booked: number; executed: number; qtyCtn: number
      shops: Set<string>; skuDistinctSum: number
      per: Map<string, { booked: number; executed: number }>
    }
    const bkAgg = new Map<string, BkAgg>()
    const shAgg = new Map<string, { name: string; code: string; city: string; address: string; booker: string; channel: string; booked: number; executed: number; returns: number }>()
    let retTotal = 0

    for (const o of orders) {
      // booker filter (effective booker = order ka booker, warna outlet ka assigned)
      const bkId = o.salesmanId ?? o.outlet.salesman?.id ?? ''
      if (bookerId && bkId !== bookerId) continue
      const ch = selSet.has(o.channel) ? o.channel : null
      const bkName = o.salesman?.name ?? o.outlet.salesman?.name ?? 'Unassigned'
      const delivered = o.status === 'DELIVERED' || o.status === 'PARTIALLY_DELIVERED'
      let orderBooked = 0
      let orderCtn = 0
      const skuSet = new Set<string>()
      for (const it of o.items) {
        const lineNet = r2(it.lineTotal - (it.tradeOfferAmt || 0))
        orderBooked = r2(orderBooked + lineNet)
        orderCtn = r2(orderCtn + (it.qty + (it.freeQty || 0)) / (upc.get(it.productId) ?? 1))
        skuSet.add(it.productId)
        if (ch) {
          const a = chAgg.get(ch)!
          a.booked = r2(a.booked + lineNet)
          if (delivered) a.executed = r2(a.executed + lineNet)
          a.qtyCtn = r2(a.qtyCtn + (it.qty + (it.freeQty || 0)) / (upc.get(it.productId) ?? 1))
        }
      }
      if (ch) {
        const a = chAgg.get(ch)
        if (a) { a.bills += 1; a.shops.add(o.outlet.id) }
        let b = bkAgg.get(bkId)
        if (!b) { b = { name: bkName, calls: 0, bills: 0, booked: 0, executed: 0, qtyCtn: 0, shops: new Set(), skuDistinctSum: 0, per: new Map() }; bkAgg.set(bkId, b) }
        b.booked = r2(b.booked + orderBooked)
        if (delivered) b.executed = r2(b.executed + orderBooked)
        b.qtyCtn = r2(b.qtyCtn + orderCtn)
        b.bills += 1
        b.skuDistinctSum += skuSet.size
        b.shops.add(o.outlet.id)
        let pv = b.per.get(ch)
        if (!pv) { pv = { booked: 0, executed: 0 }; b.per.set(ch, pv) }
        pv.booked = r2(pv.booked + orderBooked)
        if (delivered) pv.executed = r2(pv.executed + orderBooked)
        // shop rows — selected channels ki shops
        let sh = shAgg.get(o.outlet.id)
        if (!sh) {
          sh = {
            name: o.outlet.name, code: o.outlet.code, city: o.outlet.city, address: o.outlet.address ?? '',
            booker: o.outlet.salesman?.name ?? bkName, channel: o.outlet.channel,
            booked: 0, executed: 0, returns: 0,
          }
          shAgg.set(o.outlet.id, sh)
        }
        sh.booked = r2(sh.booked + orderBooked)
        if (delivered) sh.executed = r2(sh.executed + orderBooked)
      }
    }

    for (const r of returns) {
      const ch = r.outlet?.channel && selSet.has(r.outlet.channel) ? r.outlet.channel : null
      let v = 0
      for (const it of r.items) v = r2(v + (it.value || 0))
      retTotal = r2(retTotal + v)
      if (ch) chAgg.get(ch)!.returns = r2(chAgg.get(ch)!.returns + v)
      const sh = shAgg.get(r.outletId)
      if (sh) sh.returns = r2(sh.returns + v)
    }

    // calls per booker (PJP) — order-scope bookers par map
    for (const [id, b] of bkAgg) b.calls = callsByBooker.get(id) ?? 0

    const totalBooked = r2([...chAgg.values()].reduce((t, a) => t + a.booked, 0))
    const totalExecuted = r2([...chAgg.values()].reduce((t, a) => t + a.executed, 0))
    const totalBills = [...chAgg.values()].reduce((t, a) => t + a.bills, 0)

    // ---- channel rows ----
    const channelRows = [...chAgg.entries()]
      .map(([name, a]) => {
        const net = r2(a.booked - a.returns)
        const act = activeCh.get(name) ?? 0
        return {
          name,
          activeShops: act,
          shopsBought: a.shops.size,
          strikeRate: act > 0 ? r2((a.shops.size / act) * 100) : 0,
          bills: a.bills,
          qtyCtn: a.qtyCtn,
          booked: a.booked,
          executed: a.executed,
          execPct: a.booked > 0 ? r2((a.executed / a.booked) * 100) : 0,
          returns: a.returns,
          net,
          avgPerShop: a.shops.size > 0 ? r2(net / a.shops.size) : 0,
          sharePct: 0,
        }
      })
      // 'Sab channels' view mein sirf active (koi activity wale) — selection mein zero bhi
      .filter((r) => selChannels.length > 0 || r.bills > 0 || r.booked > 0 || r.returns > 0)
    const netTotalCh = r2(channelRows.reduce((t, r) => t + r.net, 0))
    for (const r of channelRows) r.sharePct = netTotalCh > 0 ? r2((r.net / netTotalCh) * 100) : 0
    channelRows.sort((x, y) => y.net - x.net)

    // ---- booker matrix: top channels by booked + others ----
    const matrixChannels = [...chAgg.entries()].sort((x, y) => y[1].booked - x[1].booked).slice(0, MATRIX_CAP).map(([name]) => name)
    const matrixSet = new Set(matrixChannels)
    const matrixHasOthers = sel.length > MATRIX_CAP

    const bookerRows = [...bkAgg.entries()].map(([id, b]) => {
      const vals: Record<string, { booked: number; executed: number }> = {}
      const others = { booked: 0, executed: 0 }
      for (const [ch, pv] of b.per) {
        if (matrixSet.has(ch)) vals[ch] = pv
        else { others.booked = r2(others.booked + pv.booked); others.executed = r2(others.executed + pv.executed) }
      }
      // contribution % — booked share per channel (top 3 badges, screenshot jaisa)
      const contrib = [...b.per.entries()]
        .sort((x, y) => y[1].booked - x[1].booked)
        .slice(0, 3)
        .map(([ch, pv]) => `${ch} ${b.booked > 0 ? Math.round((pv.booked / b.booked) * 100) : 0}%`)
        .join(' • ') + (b.per.size > 3 ? ' …' : '')
      const actBk = activeBk.get(id) ?? 0
      return {
        id,
        booker: b.name,
        prodOutletPct: actBk > 0 ? r2((b.shops.size / actBk) * 100) : 0,
        calls: b.calls,
        bills: b.bills,
        prodCallPct: b.calls > 0 ? r2((b.bills / b.calls) * 100) : 0,
        dropSize: b.bills > 0 ? r2(b.executed / b.bills) : 0,
        qtyCtn: b.qtyCtn,
        skuPerBill: b.bills > 0 ? r2(b.skuDistinctSum / b.bills) : 0,
        vals, others,
        totalBooked: b.booked,
        totalExecuted: b.executed,
        execPct: b.booked > 0 ? r2((b.executed / b.booked) * 100) : 0,
        contrib,
      }
    })
    bookerRows.sort((x, y) => y.totalBooked - x.totalBooked)

    // ---- shop rows ----
    const shopRows = [...shAgg.entries()]
      .map(([outletId, s]) => ({ outletId, ...s, net: r2(s.booked - s.returns) }))
      .sort((x, y) => y.booked - x.booked)
      .slice(0, SHOP_CAP)

    const shopsServed = shAgg.size
    const overallSkuPerBill = totalBills > 0 ? r2([...bkAgg.values()].reduce((t, b) => t + b.skuDistinctSum, 0) / totalBills) : 0

    return Response.json({
      range: { from: from.toISOString(), to: to.toISOString() },
      summary: {
        activeShops,
        shopsServed,
        strike: activeShops > 0 ? r2((shopsServed / activeShops) * 100) : 0,
        booked: totalBooked,
        executed: totalExecuted,
        execPct: totalBooked > 0 ? r2((totalExecuted / totalBooked) * 100) : 0,
        returns: retTotal,
        net: r2(totalBooked - retTotal),
        bills: totalBills,
        dropSize: totalBills > 0 ? r2(totalExecuted / totalBills) : 0,
        skuPerBill: overallSkuPerBill,
      },
      channelRows,
      matrixChannels,
      matrixHasOthers,
      bookerRows,
      shopRows,
    })
  } catch (e) {
    console.error('reports/channel-sale', e)
    return jsonError('Channel sale report fail — server error', 500)
  }
}
