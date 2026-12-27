import { jsonError, megaBlocked } from '@/lib/dms-scope'
import { requireUser } from '@/lib/api-auth'
import { bookerList, companyList, cityList } from '@/lib/reports-kit-server'
import { readShopCategories } from '@/lib/dms-settings'
import { db } from '@/lib/db'

// ============================================================
// Task 74 — FILTER-OPTIONS (light endpoint — filter-first reports)
// Report pages ab khulte hi heavy report query NAHI chalati —
// sirf ye chhota endpoint load hota hai jis se booker/company
// dropdowns barte hain. Actual report data tab fetch hota hai
// jab user filters set kar ke "Report Load Karein" dabata hai
// (useReportGate — reports-kit).
// ============================================================

export async function GET(req: Request) {
  try {
    // Task 95: identity cookie se (userId param IGNORE — IDOR band)
    const auth = await requireUser(req)
    if ('error' in auth) return auth.error
    const user = auth.user
    const mb = megaBlocked(user.role)
    if (mb) return mb
    if (user.role !== 'DISTRIBUTOR') return jsonError('Reports sirf distributor account ke liye hain', 403)
    if (!user.profile) return jsonError('Distributor profile not found', 404)
    const profileId = user.profile.id
    const [bookers, companies, cities, brands, skus, shopCats, outletChannels] = await Promise.all([
      bookerList(profileId), companyList(profileId), cityList(profileId),
      // Task 157: brand multi-select (brand-wise sale report ke liye)
      db.brand.findMany({ where: { distributorId: profileId }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      // Task 158: SKU multi-select — products SKU+name+brand+company ke sath
      // (user: "CBL ke brands Gala, Tuc, Candi, Zeera — CDM Rs.20/30/50... SKU select ka option bhi chahiye")
      db.product.findMany({
        where: { distributorId: profileId },
        select: { id: true, sku: true, name: true, isActive: true, brand: { select: { name: true } }, company: { select: { name: true } } },
        orderBy: [{ name: 'asc' }, { sku: 'asc' }],
      }),
      // Task 159: channel multi-select (channel-wise sale report) — Task 92 shop
      // categories + jo asal shops par parhe hain (legacy values bhi)
      readShopCategories(profileId),
      db.outlet.groupBy({ by: ['channel'], where: { distributorId: profileId }, _count: true }),
    ])
    const channels = [...new Set([...shopCats, ...outletChannels.map((g) => g.channel)])].filter(Boolean).sort()
    return Response.json({
      bookers: bookers.map((b) => ({ id: b.id, label: b.name })),
      companies: companies.map((c) => ({ id: c.id, label: c.name })),
      cities: cities.map((c) => ({ id: c, label: c })),
      brands: brands.map((b) => ({ id: b.id, label: b.name })),
      channels: channels.map((c) => ({ id: c, label: c })),
      skus: skus.map((p) => ({
        id: p.id,
        sku: p.sku,
        name: p.name,
        brand: p.brand?.name ?? '',
        company: p.company?.name ?? '',
        inactive: !p.isActive,
      })),
    })
  } catch (e) {
    console.error('reports/filter-options error', e)
    return jsonError('Filter options load nahi hue', 500)
  }
}
