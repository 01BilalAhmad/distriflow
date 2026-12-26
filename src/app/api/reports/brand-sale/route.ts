import { db } from '@/lib/db'
import { jsonError, megaBlocked } from '@/lib/dms-scope'
import { requireUser } from '@/lib/api-auth'
import { parseRange, cityWhere, r2 } from '@/lib/reports-kit-server'

// ============================================================
// Task 157 — BRAND WISE SALE REPORT (selective brands + strike rate + locations)
// User: "brand wise sale nikalny wali report bnao Jahan pr hm selective brands ko
// select kr k us ki report dykh skin us ki LPPC ECO BP Strick rate shops ka on
// locations ya reports to bna do full accurate ho"
//
// Jawab do hissa:
//   1) BRAND SUMMARY — selected (ya sab) brands ki sale: SKUs, Qty (Ctn),
//      Gross → Trade Offer → Returns → NET Sale (sku-profit ka NET convention:
//      lineTotal (gross − scheme − manual) − tradeOfferAmt − approved returns),
//      shops jo brand uthayen, STRIKE RATE % (brand uthane wali shops ÷ total
//      active shops), avg sale/shop, share %.
//   2) SHOP-WISE MATRIX — har shop (code, city, area/address, booker) × selected
//      brand columns (net Rs) + total + kitne brands uthaye (n/N). Shop ki
//      LOCATION (city + address) table mein mojood.
//
// Sale modes: ALL = non-cancelled booked orders (reports convention — Task 66),
// SETTLED = sirf DELIVERED / PARTIALLY_DELIVERED (Task 149 settled-sale rule).
// Strike rate denominator: distributor ki ACTIVE shops (city filter lagta hai).
// ============================================================

const MATRIX_CAP = 10 // shop matrix columns (compact print) — baaqi brands "Others" col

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
    const statusMode = url.searchParams.get('status') === 'SETTLED' ? 'SETTLED' : 'ALL'
    const selectedIds = (url.searchParams.get('brands') || '').split(',').map((s) => s.trim()).filter(Boolean)

    const empty = () => Response.json({
      range: { from: from.toISOString(), to: to.toISOString() },
      statusMode,
      summary: { totalActiveShops: 0, brandsInScope: 0, netSale: 0, returnTotal: 0, shopsServed: 0, overallStrike: 0, avgSalePerShop: 0 },
      brandRows: [], matrixBrands: [], matrixHasOthers: false, shopRows: [],
    })

    // ---- tenant brands (selection validate bhi isi se — cross-tenant injection band) ----
    const tenantBrands = await db.brand.findMany({
      where: { distributorId: profileId },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    })
    const brandName = new Map(tenantBrands.map((b) => [b.id, b.name]))
    const scopeIds = selectedIds.length > 0 ? selectedIds.filter((id) => brandName.has(id)) : tenantBrands.map((b) => b.id)
    if (scopeIds.length === 0) return empty()

    // ---- products → brand map (qty cartons + SKU counts + returns mapping) ----
    const products = await db.product.findMany({
      where: { distributorId: profileId, brandId: { in: scopeIds } },
      select: { id: true, brandId: true, unitsPerCarton: true },
    })
    const pBrand = new Map(products.map((p) => [p.id, p.brandId]))
    const pUpc = new Map(products.map((p) => [p.id, Math.max(1, p.unitsPerCarton || 1)]))

    // ---- sold lines (period + scope) ----
    const orders = await db.order.findMany({
      where: {
        distributorId: profileId,
        orderDate: { gte: from, lte: to },
        status: statusMode === 'SETTLED' ? { in: ['DELIVERED', 'PARTIALLY_DELIVERED'] } : { not: 'CANCELLED' },
        outlet: cityWhere(city),
      },
      select: {
        outletId: true,
        items: { select: { productId: true, qty: true, freeQty: true, lineTotal: true, tradeOfferAmt: true } },
        outlet: {
          select: {
            name: true, code: true, city: true, address: true, channel: true,
            salesman: { select: { name: true } },
          },
        },
      },
    })

    // ---- approved returns in period (NET accuracy — sku-profit convention) ----
    const returns = await db.saleReturn.findMany({
      where: { outlet: { distributorId: profileId, ...cityWhere(city) }, status: 'APPROVED', createdAt: { gte: from, lte: to } },
      select: { items: { select: { productId: true, value: true } } },
    })

    // ---- aggregate ----
    type BrandAgg = { qtyPcs: number; gross: number; tradeOffer: number; shops: Set<string>; skus: Set<string> }
    const bAgg = new Map<string, BrandAgg>()
    for (const id of scopeIds) bAgg.set(id, { qtyPcs: 0, gross: 0, tradeOffer: 0, shops: new Set(), skus: new Set() })

    type ShopAgg = { name: string; code: string; city: string; address: string; booker: string; vals: Map<string, number>; total: number }
    const sAgg = new Map<string, ShopAgg>()

    const skuQty = new Map<string, number>() // SKU-wise pcs — carton conversion UPC se (accurate)

    for (const o of orders) {
      for (const it of o.items) {
        const bid = pBrand.get(it.productId)
        if (!bid) continue // scope ke ilawa brand — skip
        const agg = bAgg.get(bid)!
        const lineNet = r2(it.lineTotal - (it.tradeOfferAmt || 0))
        agg.qtyPcs += it.qty + (it.freeQty || 0)
        agg.gross = r2(agg.gross + it.lineTotal)
        agg.tradeOffer = r2(agg.tradeOffer + (it.tradeOfferAmt || 0))
        agg.shops.add(o.outletId)
        agg.skus.add(it.productId)
        skuQty.set(it.productId, (skuQty.get(it.productId) ?? 0) + it.qty + (it.freeQty || 0))
        let s = sAgg.get(o.outletId)
        if (!s) {
          s = {
            name: o.outlet.name, code: o.outlet.code, city: o.outlet.city,
            address: o.outlet.address ?? '', booker: o.outlet.salesman?.name ?? 'Unassigned',
            vals: new Map(), total: 0,
          }
          sAgg.set(o.outletId, s)
        }
        s.vals.set(bid, r2((s.vals.get(bid) ?? 0) + lineNet))
        s.total = r2(s.total + lineNet)
      }
    }

    const retByBrand = new Map<string, number>()
    let returnTotal = 0
    for (const r of returns) {
      for (const it of r.items) {
        const bid = pBrand.get(it.productId)
        if (!bid) continue
        retByBrand.set(bid, r2((retByBrand.get(bid) ?? 0) + (it.value || 0)))
        returnTotal = r2(returnTotal + (it.value || 0))
      }
    }

    // ---- strike denominator: ACTIVE shops in scope (city filter lagta hai) ----
    const totalActiveShops = await db.outlet.count({ where: { distributorId: profileId, isActive: true, ...cityWhere(city) } })

    const brandCtn = new Map<string, number>()
    for (const [pid, pcs] of skuQty) {
      const bid = pBrand.get(pid)!
      brandCtn.set(bid, r2((brandCtn.get(bid) ?? 0) + pcs / (pUpc.get(pid) ?? 1)))
    }

    const brandRows = [...bAgg.entries()]
      .map(([id, a]) => {
        // NET = Gross − Trade Offer − Approved Returns — clamp NAHI (returns > sale
        // ho to negative NET asli haqeeqat hai — report par dikhna chahiye)
        const net = r2(a.gross - a.tradeOffer - (retByBrand.get(id) ?? 0))
        return {
          id,
          name: brandName.get(id) ?? id,
          skuCount: a.skus.size,
          qtyCtn: brandCtn.get(id) ?? 0,
          qtyPcs: a.qtyPcs,
          gross: a.gross,
          tradeOffer: a.tradeOffer,
          returns: retByBrand.get(id) ?? 0,
          net,
          shopsBought: a.shops.size,
          strikeRate: totalActiveShops > 0 ? r2((a.shops.size / totalActiveShops) * 100) : 0,
          avgPerShop: a.shops.size > 0 ? r2(net / a.shops.size) : 0,
          sharePct: 0,
        }
      })
      // explicitly selected brands ki ZERO-sale rows bhi dikhein (user ne poochha —
      // "is brand ki is period mein sale nahi hui" bhi jawab hai); 'Sab Brands' view
      // mein sirf active (bika hone wale) brands — warna dead brands ka shor
      .filter((r) => selectedIds.length > 0 || r.qtyPcs > 0 || r.gross > 0 || r.returns > 0)
      .sort((x, y) => y.net - x.net)

    const netTotal = r2(brandRows.reduce((t, r) => t + r.net, 0))
    for (const r of brandRows) r.sharePct = netTotal > 0 ? r2((r.net / netTotal) * 100) : 0

    // matrix columns: net ke hisab se sab rows (zero bhi — selection order preserved)
    // → top 10 cap + Others; explicit selection mein selected brands hi hote hain
    const matrixSource = [...brandRows].sort((x, y) => y.net - x.net)
    const matrixBrands = matrixSource.slice(0, MATRIX_CAP).map((r) => ({ id: r.id, name: r.name }))
    const matrixHasOthers = brandRows.length > MATRIX_CAP
    const matrixIds = new Set(matrixBrands.map((b) => b.id))

    const shopRows = [...sAgg.entries()]
      .map(([outletId, s]) => {
        const vals: Record<string, number> = {}
        let others = 0
        for (const [bid, v] of s.vals) {
          if (matrixIds.has(bid)) vals[bid] = v
          else others = r2(others + v)
        }
        return {
          outletId, shop: s.name, code: s.code, city: s.city, address: s.address, booker: s.booker,
          vals, others, total: s.total,
          brandsBought: s.vals.size,
        }
      })
      .sort((x, y) => y.total - x.total)
      .slice(0, 2000) // safety cap — bohat bare distributors par bhi system zinda

    const shopsServed = sAgg.size
    const overallStrike = totalActiveShops > 0 ? r2((shopsServed / totalActiveShops) * 100) : 0

    return Response.json({
      range: { from: from.toISOString(), to: to.toISOString() },
      statusMode,
      summary: {
        totalActiveShops,
        brandsInScope: brandRows.length,
        netSale: netTotal,
        returnTotal,
        shopsServed,
        overallStrike,
        avgSalePerShop: shopsServed > 0 ? r2(netTotal / shopsServed) : 0,
      },
      brandRows,
      matrixBrands,
      matrixHasOthers,
      shopRows,
    })
  } catch (e) {
    console.error('reports/brand-sale', e)
    return jsonError('Brand sale report fail — server error', 500)
  }
}
