import { db } from '@/lib/db'
import { jsonError, megaBlocked } from '@/lib/dms-scope'
import { requireUser } from '@/lib/api-auth'
import { advanceTaxFor, getTaxRates, matchShopCategory, readShopCategories } from '@/lib/dms-settings'
import { computeOrderLines, recalcManualDiscount, applyManualMerge, orderGrandPayable } from '@/lib/dms-order-calc'
import { ensureOutletBalance, computeAdvanceProjection } from '@/lib/dms-credit'
import { audit, type AuditActor } from '@/lib/audit'

const DAY_CODES = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const

function sanitizeVisitDays(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const days = raw.split(',').map((d) => d.trim().toUpperCase()).filter((d) => (DAY_CODES as readonly string[]).includes(d))
  return Array.from(new Set(days)).join(',')
}

/** Per-bill recalc result — admin toast/detail isi se dikhata hai */
type RecalcRow = {
  orderNo: string
  schemeBefore: number
  schemeDiscount: number
  manualDiscount: number
  totalBefore: number
  total: number
}

/**
 * Task 172 — SHOP CHANNEL/FILER HEAL: shop ke khule (CONFIRMED, unprocessed) bills ko
 * shop ke FINAL channel + filer status par dobara calculate karta hai.
 *
 * Kyun zaroori tha: scheme matching shop ke channel + filerStatus par chalti hai
 * (computeOrderLines 4 AND filters). Booker-tagged shop ka snapshot tag payload se banta
 * hai — app tag form channel/NTN na bheje to shop GENERAL/NON_FILER ban jati hai aur
 * channel/filer-scoped schemes us shop ki HAR bill par skip ho jati hain (scheme Rs 0).
 * Admin ne shop edit kar ke channel/NTN theek bhi kiya to purani bills apna FROZEN
 * snapshot rakhti thin — approve/edit ke waqt ye helper bills ko final shop values par
 * recalc kar deta hai.
 *
 * Math (order stock-allocation edit — UPDATE_ITEMS — jaisa hi):
 *   - lines apni BOOKED rate / GST-rate / Trade-Offer snapshots rakhti hain (Task 41/45)
 *   - scheme stack CURRENT active schemes se live banta hai (Task 86 unprocessed-bill
 *     philosophy — orders list in bills ko waise hi live recalc par dikhati hai)
 *   - manual discount stored type/value se re-derive (recalcManualDiscount)
 *   - advance-tax RATE snapshot preserve, amount naye base par
 *   - account snapshot (prevBalance + advance projection) bhi refresh
 */
async function recalcShopOpenOrders(
  outletId: string,
  channel: string,
  filerStatus: string | null,
  tenantId: string,
  actor: AuditActor,
  req: Request,
): Promise<RecalcRow[]> {
  const open = await db.order.findMany({
    where: { outletId, status: 'CONFIRMED', summaryId: null },
    include: { items: true },
    orderBy: { orderDate: 'asc' },
  })
  if (open.length === 0) return []

  const productIds = [...new Set(open.flatMap((o) => o.items.map((i) => i.productId)))]
  const products = await db.product.findMany({
    where: { isActive: true, distributorId: tenantId, id: { in: productIds } },
    include: { company: { select: { taxMode: true } } },
  })
  const calcProducts = products.map((p) => ({ ...p, taxMode: p.company?.taxMode ?? 'CLAIM' }))
  const schemesRaw = await db.scheme.findMany({
    where: { isActive: true, distributorId: tenantId, OR: [{ endDate: null }, { endDate: { gte: new Date() } }] },
    include: { category: { select: { name: true } } },
  })
  const schemes = schemesRaw.map((s) => ({ ...s, categoryName: s.category?.name ?? null }))
  const ratesNow = await getTaxRates(tenantId)

  const rows: RecalcRow[] = []
  for (const o of open) {
    // Stored lines se incoming — qty pcs seedha, rate/GST/TO booked snapshots freeze,
    // scheme/schemeStack snapshot STRIP (current schemes par live calc)
    const incoming = o.items.map((it) => ({
      productId: it.productId,
      qty: it.qty,
      rate: it.rate,
      tradeOffer: it.tradeOfferAmt > 0 ? it.tradeOfferAmt : 0,
      bookedGstRate: it.gstRate ?? undefined,
    }))
    const { lines, subtotal, schemeDiscount, tradeOfferTotal } = computeOrderLines(calcProducts, schemes, incoming, channel, filerStatus)
    if (lines.length === 0) continue // product deleted/deactivated — bill untouched

    const manual = recalcManualDiscount(o.manualDiscType, o.manualDiscValue, subtotal, schemeDiscount)
    const total = Math.round((subtotal - schemeDiscount - manual.manualDiscount) * 100) / 100
    const gstTotal = applyManualMerge(lines, manual.manualDiscount)
    const advBase = Math.max(0, Math.round((total - tradeOfferTotal + gstTotal) * 100) / 100)
    // Advance-tax RATE snapshot (booking waqt ka) preserve — null ho to current settings
    const taxRate = o.advanceTaxRate ?? advanceTaxFor(advBase, filerStatus, ratesNow).rate
    const tax = advanceTaxFor(advBase, filerStatus, { filer: taxRate, nonFiler: taxRate })
    // Task 26: order tax-mode snapshot naye lines ke modes se refresh
    const modeSet = new Set(lines.map((l) => l.taxMode ?? 'CLAIM'))
    const taxMode = modeSet.size === 1 ? [...modeSet][0] : 'MIXED'

    await db.$transaction(async (tx) => {
      await tx.orderItem.deleteMany({ where: { orderId: o.id } })
      await tx.orderItem.createMany({
        // Task 26: CalcLine.taxMode calc-chain field hai — OrderItem column NAHI, strip
        data: lines.map(({ taxMode: _tm, ...l }) => ({ orderId: o.id, ...l })),
      })
      await tx.order.update({
        where: { id: o.id },
        data: {
          channel,
          filerStatus,
          subtotal,
          schemeDiscount,
          manualDiscount: manual.manualDiscount,
          manualDiscType: manual.manualDiscType,
          manualDiscValue: manual.manualDiscValue,
          total,
          tradeOfferTotal,
          gstTotal,
          taxMode,
          advanceTaxRate: tax.rate,
          advanceTax: tax.amount,
        },
      })
    })

    // Task 102: bill recalc par account snapshot bhi refresh — naya payable par advance
    // projection dobara (khud ka claim exclude, dusri unsettled bills ka claim minus)
    const payable = orderGrandPayable({ total, tradeOfferTotal, gstTotal, advanceTax: tax.amount })
    const prevBalance = Math.max(0, await ensureOutletBalance(outletId))
    const projection = await computeAdvanceProjection(outletId, payable, o.id)
    await db.order.update({
      where: { id: o.id },
      data: { prevBalance, advanceApplied: projection.applied, advanceAppliedNote: projection.note },
    })

    await audit(
      actor,
      'ORDER_EDIT',
      { req, entity: 'Order', entityId: o.id, detail: `${o.orderNo} shop channel/filer heal recalc — scheme Rs ${fmt2(o.schemeDiscount)} → Rs ${fmt2(schemeDiscount)}, total Rs ${fmt2(o.total)} → Rs ${fmt2(total)}` },
    )
    rows.push({ orderNo: o.orderNo, schemeBefore: o.schemeDiscount, schemeDiscount, manualDiscount: manual.manualDiscount, totalBefore: o.total, total })
  }
  return rows
}

/** Money format helper (audit detail ke liye) */
function fmt2(n: number): string {
  return String(Math.round(n * 100) / 100)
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
    const actor: AuditActor = { id: user.id, name: user.name, role: user.role, tenantId: user.profile.id }

    // ---- APPROVE action ----
    if (body.action === 'APPROVE') {
      if (outlet.status === 'APPROVED') return jsonError('This shop is already approved')
      const updated = await db.outlet.update({ where: { id }, data: { status: 'APPROVED' } })
      // Task 172: approve par khule bills shop ke FINAL channel/filer par recalc —
      // tag-waqt ka galat snapshot (channel GENERAL / filer missing) heal ho jata hai
      let recalculated: RecalcRow[] = []
      let recalcError: string | null = null
      try {
        recalculated = await recalcShopOpenOrders(id, updated.channel, updated.filerStatus, user.profile.id, actor, req)
      } catch (e) {
        console.error('new-shops approve recalc failed', e)
        recalcError = 'Bills could not be recalculated — open them via stock-allocation edit to refresh scheme/discount'
      }
      const msg = recalculated.length > 0
        ? `Shop approved — ${recalculated.length} open order${recalculated.length > 1 ? 's were' : ' was'} re-checked with the shop's channel and scheme/discount re-applied (${recalculated.map((r) => r.orderNo).join(', ')})`
        : recalcError
          ? `Shop approved — ${recalcError}`
          : 'Shop approved — it now appears in Outlets, route and orders'
      return Response.json({
        outlet: { id: updated.id, code: updated.code, name: updated.name, status: updated.status },
        recalculatedOrders: recalculated.length,
        recalculations: recalculated,
        message: msg,
      })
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

    // Task 172: channel/filer badla to khule bills bhi naye scope par recalc —
    // approve se PEHLE ya BAAD dono tarah ke corrections heal ho jate hain
    const scopeChanged = data.channel !== undefined || data.filerStatus !== undefined
    let recalculated: RecalcRow[] = []
    if (scopeChanged) {
      const fresh = await db.outlet.findUnique({ where: { id }, select: { channel: true, filerStatus: true } })
      if (fresh) {
        try {
          recalculated = await recalcShopOpenOrders(id, fresh.channel, fresh.filerStatus, user.profile.id, actor, req)
        } catch (e) {
          console.error('new-shops edit recalc failed', e)
        }
      }
    }
    const msg = recalculated.length > 0
      ? `Shop updated — ${recalculated.length} open order${recalculated.length > 1 ? 's were' : ' was'} recalculated with the shop's channel; scheme/discount re-applied (${recalculated.map((r) => r.orderNo).join(', ')})`
      : 'Shop updated'
    return Response.json({ outlet: updated, recalculatedOrders: recalculated.length, recalculations: recalculated, message: msg })
  } catch (e) {
    console.error(e)
    return jsonError('Shop update failed', 500)
  }
}
