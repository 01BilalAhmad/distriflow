import { db } from '@/lib/db'
import { jsonError, megaBlocked } from '@/lib/dms-scope'
import { requireUser } from '@/lib/api-auth'
import { parseRange, cityWhere, r2 } from '@/lib/reports-kit-server'

// ============================================================
// Task 157 — BRAND WISE SALE REPORT (selective brands + strike rate + locations)
// User: "brand wise sale nikalny wali report bnao Jahan pr hm selective brands
// ko select kr k us ki report dykh skin us ki LPPC ECO BP Strick rate shops ka
// on locations ya reports to bna do full accurate ho"
//
// Task 158 — SKU (PRODUCT) SELECT bhi (user: "brand main Sirf company aa rhi hy —
// CBL ke brands Gala, Tuc, Candi, Zeera; Cadbury ke CDM Rs.20/30/50/100/150 —
// ya products sku select krny ka option bhi chahiye"):
//   • `skus` param — product IDs multi-select (cross-tenant validated)
//   • SKU + brand dono selected → intersection (selected SKUs jin ke brands
//     bhi selected hain); sirf SKUs → wohi SKUs; sirf brands → un ke sab SKUs
//   • SKU-WISE SUMMARY section — har SKU: Qty (Ctn), Gross → TO → Returns →
//     NET, shops, strike rate, avg/shop (brand summary ka SKU-level detail)
//
// Jawab do hissa:
//   1) BRAND SUMMARY — selected (ya sab) brands ki sale: SKUs, Qty (Ctn),
//      Gross → Trade Offer → Returns → NET Sale (sku-profit ka NET convention:
//      lineTotal (gross − scheme − manual) − tradeOfferAmt − approved returns),
//      shops jo brand uthayen, STRIKE RATE % (brand uthane wali shops ÷ total
//      active shops), avg sale/shop, share %.
//   2) SKU-WISE SUMMARY — scope ke har product ka poora hisaab (upar wale
//      convention par — brand ka roll-up isme se banta hai).
//   3) SHOP-WISE MATRIX — har shop (code, city, area/address, booker) × selected
//      brand columns (net Rs) + total + kitne brands uthaye (n/N). Shop ki
//      LOCATION (city + address) table mein mojood.
//
// Sale modes: ALL = non-cancelled booked orders (reports convention — Task 66),
// SETTLED = sirf DELIVERED / PARTIALLY_DELIVERED (Task 149 settled-sale rule).
// Strike rate denominator: distributor ki ACTIVE shops (city filter lagta hai).
// ============================================================

const MATRIX_CAP = 10 // shop matrix columns (compact print) — baaqi brands "Others" col
const SKU_CAP = 1000 // SKU rows safety cap (bohat bare catalog par bhi zinda)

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
    const selectedSkuParams = (url.searchParams.get('skus') || '').split(',').map((s) => s.trim()).filter(Boolean) // Task 158

    const empty = () => Response.json({
      range: { from: from.toISOString(), to: to.toISOString() },
      statusMode,
      summary: { totalActiveShops: 0, brandsInScope: 0, skusInScope: 0, netSale: 0, returnTotal: 0, shopsServed: 0, overallStrike: 0, avgSalePerShop: 0 },
      brandRows: [], skuRows: [], matrixBrands: [], matrixHasOthers: false, shopRows: [],
    })

    // ---- tenant brands (selection validate bhi isi se — cross-tenant injection band) ----
    const tenantBrands = await db.brand.findMany({
      where: { distributorId: profileId },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    })
    const brandName = new Map(tenantBrands.map((b) => [b.id, b.name]))

    // ---- tenant products (Task 158: SKU scope resolution + brand map + UPC) ----
    const products = await db.product.findMany({
      where: { distributorId: profileId },
      select: {
        id: true, sku: true, name: true, brandId: true, unitsPerCarton: true,
        company: { select: { name: true } },
      },
    })
    const pBrand = new Map(products.map((p) => [p.id, p.brandId]))
    const pUpc = new Map(products.map((p) => [p.id, Math.max(1, p.unitsPerCarton || 1)]))
    const tenantSkuIds = new Set(products.map((p) => p.id))

    // ---- scope resolution: SKUs (validated) → brands (validated) → intersection ----
    const selSkuIds = selectedSkuParams.filter((id) => tenantSkuIds.has(id))
    const selBrandIds = selectedIds.filter((id) => brandName.has(id))
    const selSkuSet = new Set(selSkuIds)
    const selBrandSet = new Set(selBrandIds)

    let scopeProducts = products
    if (selSkuIds.length > 0) {
      scopeProducts = scopeProducts.filter((p) => selSkuSet.has(p.id))
      if (selBrandIds.length > 0) scopeProducts = scopeProducts.filter((p) => selBrandSet.has(p.brandId))
    } else if (selBrandIds.length > 0) {
      scopeProducts = scopeProducts.filter((p) => selBrandSet.has(p.brandId))
    }
    if (scopeProducts.length === 0) return empty()

    const scopeIds = [...new Set(scopeProducts.map((p) => p.brandId))]
    // zero-sale rows: jab user ne KUCH select kiya ho (brands ya SKUs) to scope ke
    // sab brands/SKUs dikhein (zero-sale bhi — "is period mein sale nahi hui" bhi
    // jawab hai); 'Sab' view mein sirf active (bika hone wale) — warna dead ka shor
    const showZero = selSkuIds.length > 0 || selBrandIds.length > 0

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

    // Task 158 — SKU-level agg (brand ka roll-up isi se bhi cross-check hota hai)
    type SkuAgg = { qtyPcs: number; gross: number; tradeOffer: number; shops: Set<string> }
    const kAgg = new Map<string, SkuAgg>()
    for (const p of scopeProducts) kAgg.set(p.id, { qtyPcs: 0, gross: 0, tradeOffer: 0, shops: new Set() })

    type ShopAgg = { name: string; code: string; city: string; address: string; booker: string; vals: Map<string, number>; total: number }
    const sAgg = new Map<string, ShopAgg>()

    for (const o of orders) {
      for (const it of o.items) {
        const bid = pBrand.get(it.productId)
        if (!bid || !kAgg.has(it.productId)) continue // scope ke ilawa product — skip
        const agg = bAgg.get(bid)!
        const kAg = kAgg.get(it.productId)!
        const lineNet = r2(it.lineTotal - (it.tradeOfferAmt || 0))
        agg.qtyPcs += it.qty + (it.freeQty || 0)
        agg.gross = r2(agg.gross + it.lineTotal)
        agg.tradeOffer = r2(agg.tradeOffer + (it.tradeOfferAmt || 0))
        agg.shops.add(o.outletId)
        agg.skus.add(it.productId)
        kAg.qtyPcs += it.qty + (it.freeQty || 0)
        kAg.gross = r2(kAg.gross + it.lineTotal)
        kAg.tradeOffer = r2(kAg.tradeOffer + (it.tradeOfferAmt || 0))
        kAg.shops.add(o.outletId)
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
    const retByProduct = new Map<string, number>() // Task 158 — SKU-wise returns
    let returnTotal = 0
    for (const r of returns) {
      for (const it of r.items) {
        const bid = pBrand.get(it.productId)
        if (!bid || !kAgg.has(it.productId)) continue // scope ke ilawa — skip
        retByBrand.set(bid, r2((retByBrand.get(bid) ?? 0) + (it.value || 0)))
        retByProduct.set(it.productId, r2((retByProduct.get(it.productId) ?? 0) + (it.value || 0)))
        returnTotal = r2(returnTotal + (it.value || 0))
      }
    }

    // ---- strike denominator: ACTIVE shops in scope (city filter lagta hai) ----
    const totalActiveShops = await db.outlet.count({ where: { distributorId: profileId, isActive: true, ...cityWhere(city) } })

    const brandCtn = new Map<string, number>()
    for (const [pid, kAg] of kAgg) {
      const bid = pBrand.get(pid)!
      const ctn = kAg.qtyPcs / (pUpc.get(pid) ?? 1)
      if (ctn !== 0) brandCtn.set(bid, r2((brandCtn.get(bid) ?? 0) + ctn))
    }

    // ---- BRAND SUMMARY rows ----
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
      .filter((r) => showZero || r.qtyPcs > 0 || r.gross > 0 || r.returns > 0)
      .sort((x, y) => y.net - x.net)

    const netTotal = r2(brandRows.reduce((t, r) => t + r.net, 0))
    for (const r of brandRows) r.sharePct = netTotal > 0 ? r2((r.net / netTotal) * 100) : 0

    // ---- SKU-WISE SUMMARY rows (Task 158) ----
    const pById = new Map(products.map((p) => [p.id, p]))
    const skuRows = [...kAgg.entries()]
      .map(([pid, a]) => {
        const p = pById.get(pid)!
        const ret = retByProduct.get(pid) ?? 0
        const net = r2(a.gross - a.tradeOffer - ret)
        return {
          id: pid,
          sku: p.sku,
          name: p.name,
          brand: brandName.get(p.brandId) ?? '',
          company: p.company?.name ?? '',
          qtyCtn: r2(a.qtyPcs / (pUpc.get(pid) ?? 1)),
          qtyPcs: a.qtyPcs,
          gross: a.gross,
          tradeOffer: a.tradeOffer,
          returns: ret,
          net,
          shopsBought: a.shops.size,
          strikeRate: totalActiveShops > 0 ? r2((a.shops.size / totalActiveShops) * 100) : 0,
          avgPerShop: a.shops.size > 0 ? r2(net / a.shops.size) : 0,
        }
      })
      .filter((r) => showZero || r.qtyPcs > 0 || r.gross > 0 || r.returns > 0)
      .sort((x, y) => y.net - x.net)
      .slice(0, SKU_CAP)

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
        skusInScope: skuRows.length,
        netSale: netTotal,
        returnTotal,
        shopsServed,
        overallStrike,
        avgSalePerShop: shopsServed > 0 ? r2(netTotal / shopsServed) : 0,
      },
      brandRows,
      skuRows,
      matrixBrands,
      matrixHasOthers,
      shopRows,
    })
  } catch (e) {
    console.error('reports/brand-sale', e)
    return jsonError('Brand sale report fail — server error', 500)
  }
}
