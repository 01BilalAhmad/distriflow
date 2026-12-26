import { db } from '@/lib/db'
import { jsonError, megaBlocked } from '@/lib/dms-scope'
import { requireUser, type AuthedUser } from '@/lib/api-auth'
import { getAvailableToPromise } from '@/lib/dms-inventory'

/**
 * Task 156: PRODUCTS SKU-WISE FULL DETAIL EXPORT — poora catalog ek CSV file mein.
 * User: "Products min SKUs wise sab detail min export ka option bhi do plz ta k
 * products ki detail ko export kia jaa sky"
 *
 * GET /api/products/export -> text/csv (attachment, Excel-ready BOM + CRLF)
 * Scope: /api/products GET jaisa hi — SALESMAN = owner distributor ka catalog
 * (assigned company filter lagta hai), DISTRIBUTOR = apna poora catalog, MEGA blocked.
 *
 * Columns: SKU, name, brand, company (+ short code), category, pack sizes
 * (Pcs/Carton, Boxes/Carton, Pcs/Box), purchase/trade/consumer rates, GST (on/off + rate),
 * GP per carton, stock (Ctn/Box/Pcs formatted + raw pieces), ATP available (open bills
 * ke baad bacha hua), active status. Inactive products bhi shamil (Active column se
 * pehchan) — taake "sab detail" mile.
 */

/** CSV cell escape — comma/quote/newline ho to double-quote wrap (outlets/export wala pattern) */
function esc(v: unknown): string {
  const s = String(v ?? '')
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** Pieces -> "2 crtn + 1 box + 5 pcs" (unit-qty.tsx fmtQty ka server-side copy) */
function fmtStock(pcs: number, upc: number, pcsPerBox: number): string {
  const u = Math.max(1, upc)
  const total = Math.max(0, Math.round(pcs || 0))
  const ctn = Math.floor(total / u)
  const rem = total % u
  const box = pcsPerBox > 0 ? Math.floor(rem / pcsPerBox) : 0
  const rest = pcsPerBox > 0 ? rem % pcsPerBox : rem
  if (ctn === 0 && box === 0 && rest === 0) return '0'
  const parts: string[] = []
  if (ctn > 0) parts.push(`${ctn} crtn`)
  if (box > 0) parts.push(`${box} box`)
  if (rest > 0) parts.push(`${rest} pcs`)
  return parts.join(' + ')
}

async function tenantProfileOf(user: AuthedUser): Promise<string | null> {
  if (user.profile) return user.profile.id
  if (user.parentId) {
    const owner = await db.user.findUnique({ where: { id: user.parentId }, include: { profile: true } })
    return owner?.profile?.id ?? null
  }
  return null
}

const HEAD = [
  'SKU', 'Product Name', 'Brand', 'Company', 'Company Code', 'Category',
  'Pcs/Carton', 'Boxes/Carton', 'Pcs/Box', 'Purchase (Rs/Carton)', 'Trade (Rs/Carton)',
  'Consumer (Rs/Pc)', 'GST', 'GST Rate (%)', 'GP/Carton (Rs)', 'Stock (Ctn/Box/Pcs)',
  'Stock (Pcs)', 'Available / ATP (Pcs)', 'Active',
]

function csvResponse(body: string): Response {
  const filename = `products-export-${new Date().toISOString().slice(0, 10)}.csv`
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  })
}

export async function GET(req: Request) {
  try {
    const auth = await requireUser(req)
    if ('error' in auth) return auth.error
    const user = auth.user
    const mb = megaBlocked(user.role)
    if (mb) return mb

    const tenantId = await tenantProfileOf(user)
    if (!tenantId) {
      // Khali catalog — phir bhi valid (sirf header wali) CSV return karo
      return csvResponse(`\uFEFF${HEAD.join(',')}\r\n`)
    }

    const where: { distributorId: string; companyId?: string } = { distributorId: tenantId }
    // Order booker ki assigned company -> sirf usi company ke products (catalog view jaisa)
    if (user.role === 'SALESMAN' && user.companyId) where.companyId = user.companyId

    // Stock bhi sirf ISI tenant ke warehouses se (cross-tenant stock leak band)
    const stockFilter = { where: { warehouse: { distributorId: tenantId } } }

    const products = await db.product.findMany({
      where,
      include: {
        brand: { select: { name: true } },
        company: { select: { name: true, shortCode: true } },
        stockBatches: stockFilter,
      },
      orderBy: [{ company: { name: 'asc' } }, { name: 'asc' }],
    })

    // Task 26: per-product ATP (stock − open bills booked qty)
    const atp = await getAvailableToPromise(tenantId, products.map((p) => p.id))

    const rows = products.map((p) => {
      const stockPcs = p.stockBatches.reduce((s, b) => s + b.qty, 0)
      const gp = p.purchasePrice != null ? p.tradePrice - p.purchasePrice : null
      return [
        p.sku,
        p.name,
        p.brand.name,
        p.company?.name ?? '',
        p.company?.shortCode ?? '',
        p.category,
        String(p.unitsPerCarton),
        p.boxesPerCarton > 0 ? String(p.boxesPerCarton) : '',
        p.pcsPerBox > 0 ? String(p.pcsPerBox) : '',
        p.purchasePrice != null ? p.purchasePrice.toFixed(2) : '',
        p.tradePrice.toFixed(2),
        p.consumerPrice != null ? p.consumerPrice.toFixed(2) : '',
        p.gstEnabled ? 'Yes' : 'No',
        p.gstEnabled ? String(Math.round(p.gstRate * 100) / 100) : '',
        gp != null ? gp.toFixed(2) : '',
        fmtStock(stockPcs, p.unitsPerCarton, p.pcsPerBox),
        String(stockPcs),
        String(Math.max(0, atp.get(p.id)?.available ?? 0)),
        p.isActive ? 'Yes' : 'No',
      ].map(esc).join(',')
    })

    return csvResponse(`\uFEFF${[HEAD.join(','), ...rows].join('\r\n')}\r\n`)
  } catch (e) {
    console.error('products/export failed:', e)
    return jsonError('Product export failed', 500)
  }
}
