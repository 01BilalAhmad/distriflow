import { db } from '@/lib/db'
import { jsonError, megaBlocked } from '@/lib/dms-scope'
import { requireUser, type AuthedUser } from '@/lib/api-auth'

// Task 155 — OPENING STOCK IMPORT: distributor ke pehle din ka hamesha yehi masla tha —
// catalog (SKUs) import ho gaya lekin godown mein jo purana stock para hai wo system mein
// daal-ne ka koi tareeqa nahi. Ye route BulkImportDialog ke pattern par SKUs ke OPENING
// stock batches banata hai (StockBatch + audit ke liye StockAdjustment IN).
//
// Rules:
// - sirf Distributor (apne tenant par) — MEGA/Salesman block
// - SKU se match (case-insensitive); SKU khali ho to Product Name exact match fallback
// - units = cartons x unitsPerCarton + boxes x pcsPerBox + pcs (pack rules Product se)
// - box-level na hone par boxes > 0 = SKIP (ghalat samajhna khatarnak hota)
// - expiry DD/MM/YYYY ya YYYY-MM-DD — na samajh aaye to warning + bina expiry (stock ok)
// - batchNo khali = 'OPENING' — same product + batchNo + expiry merge (qty barh jata hai)
// - har row par StockAdjustment IN (reason 'Opening stock import') — audit trail

function distributorTenantOf(user: AuthedUser): { tenantId: string; error?: never } | { tenantId?: never; error: Response } {
  const mb = megaBlocked(user.role)
  if (mb) return { error: mb }
  if (user.role !== 'DISTRIBUTOR') return { error: jsonError('Sirf Distributor apna opening stock import kar sakta hai', 403) }
  if (!user.profile) return { error: jsonError('Distributor profile nahi mila', 404) }
  return { tenantId: user.profile.id }
}

/** Expiry parse — DD/MM/YYYY (Pakistani format pehle), phir YYYY-MM-DD / engine parse */
function parseExpiry(raw: string): { date: Date | null; warning?: string } {
  const s = raw.trim()
  if (!s) return { date: null }
  const m = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/)
  if (m) {
    const d = Number(m[1])
    const mo = Number(m[2])
    let y = m[3]
    if (y.length === 2) y = '20' + y
    const yr = Number(y)
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && yr >= 2000 && yr <= 2100) {
      const dt = new Date(yr, mo - 1, d)
      if (!isNaN(dt.getTime())) return { date: dt }
    }
  }
  const dt = new Date(s)
  if (!isNaN(dt.getTime())) return { date: dt }
  return { date: null, warning: `Expiry "${s}" samajh nahi aayi — bina expiry import hua` }
}

interface OpeningRow {
  sku?: string
  name?: string
  cartons?: string
  boxes?: string
  pcs?: string
  batchNo?: string
  expiry?: string
}

export async function POST(req: Request) {
  try {
    const auth = await requireUser(req)
    if ('error' in auth) return auth.error
    const t = distributorTenantOf(auth.user)
    if ('error' in t) return t.error
    const tenantId = t.tenantId

    const body = await req.json()
    const warehouseId = String(body.warehouseId ?? '')
    const rows = body.rows as OpeningRow[] | undefined
    if (!warehouseId) return jsonError('Warehouse select karein')
    if (!Array.isArray(rows) || rows.length === 0) return jsonError('Import rows khali hain')
    if (rows.length > 500) return jsonError('Ek dafa mein max 500 rows import ho sakte hain')

    // Warehouse tenant scope — doosre distributor ka godown touch nahi ho sakta
    const warehouse = await db.warehouse.findUnique({ where: { id: warehouseId } })
    if (!warehouse) return jsonError('Warehouse nahi mila', 404)
    if (warehouse.distributorId !== tenantId) return jsonError('Ye warehouse aap ka nahi hai', 403)

    // Tenant ke saare products — SKU aur Name dono maps (case-insensitive)
    const products = await db.product.findMany({
      where: { distributorId: tenantId },
      select: { id: true, sku: true, name: true, unitsPerCarton: true, boxesPerCarton: true, pcsPerBox: true },
    })
    const bySku = new Map(products.map((p) => [p.sku.toLowerCase(), p]))
    const byName = new Map(products.map((p) => [p.name.toLowerCase(), p]))

    // Existing batches (merge logic) — same product + batchNo + expiry par qty barhta hai
    const existingBatches: { id: string; productId: string; batchNo: string; qty: number; expDate: Date | null }[] =
      await db.stockBatch.findMany({
        where: { warehouseId },
        select: { id: true, productId: true, batchNo: true, qty: true, expDate: true },
      })

    const skipped: { row: number; name: string; reason: string }[] = []
    const warnings: { row: number; name: string; reason: string }[] = []
    let imported = 0
    let totalUnits = 0

    await db.$transaction(async (tx) => {
      for (let i = 0; i < rows.length; i++) {
        const raw = rows[i] ?? {}
        const rowNum = i + 1
        const get = (k: keyof OpeningRow) => String(raw[k] ?? '').trim()
        const sku = get('sku')
        const name = get('name')
        const rowLabel = sku || name || '(khali line)'

        const cartons = Number(get('cartons') || 0)
        const boxes = Number(get('boxes') || 0)
        const pcs = Number(get('pcs') || 0)
        if (!Number.isFinite(cartons) || !Number.isFinite(boxes) || !Number.isFinite(pcs) || cartons < 0 || boxes < 0 || pcs < 0) {
          skipped.push({ row: rowNum, name: rowLabel, reason: 'Cartons/Boxes/Pcs numbers honi chahiye (0 ya zyada)' })
          continue
        }
        if (cartons + boxes + pcs === 0) {
          skipped.push({ row: rowNum, name: rowLabel, reason: 'Qty khali hai — Cartons/Boxes/Pcs mein kuch likhein' })
          continue
        }

        // Product match: SKU pehle, warna exact name
        let product = sku ? bySku.get(sku.toLowerCase()) : undefined
        let matchedBy = 'SKU'
        if (!product && !sku && name) {
          product = byName.get(name.toLowerCase())
          matchedBy = 'name'
        }
        if (!product) {
          skipped.push({
            row: rowNum,
            name: rowLabel,
            reason: sku ? `SKU "${sku}" nahi mila (catalog mein check karein)` : `Product "${name}" nahi mila — SKU likhna behtar rehta hai`,
          })
          continue
        }
        if (matchedBy === 'name') {
          warnings.push({ row: rowNum, name: rowLabel, reason: `Name se match hua: "${product.name}" (${product.sku})` })
        }

        const upc = Math.max(1, product.unitsPerCarton)
        const ppb = product.pcsPerBox > 0 ? product.pcsPerBox : 0
        if (boxes > 0 && ppb === 0) {
          skipped.push({ row: rowNum, name: rowLabel, reason: `"${product.name}" mein BOX level nahi hai (${upc} pcs/carton) — Boxes column khali chhorein` })
          continue
        }

        const units = cartons * upc + boxes * ppb + Math.round(pcs)
        if (units <= 0) {
          skipped.push({ row: rowNum, name: rowLabel, reason: 'Units 0 nikli — qty check karein' })
          continue
        }

        const exp = parseExpiry(get('expiry'))
        if (exp.warning) warnings.push({ row: rowNum, name: rowLabel, reason: exp.warning })

        const batchNo = get('batchNo') || 'OPENING'

        // Merge: same warehouse + product + batchNo + expiry (dono null = barabar)
        const expTime = exp.date ? exp.date.getTime() : null
        const existing = existingBatches.find((b) => {
          if (b.productId !== product!.id) return false
          if (b.batchNo !== batchNo) return false
          const bTime = b.expDate ? new Date(b.expDate).getTime() : null
          return bTime === expTime
        })

        if (existing) {
          await tx.stockBatch.update({ where: { id: existing.id }, data: { qty: existing.qty + units } })
          existing.qty += units // local cache bhi barha do (agle rows ke liye)
          warnings.push({ row: rowNum, name: rowLabel, reason: `Batch "${batchNo}" maujood thi — qty merge hui (total ${existing.qty} pcs)` })
        } else {
          const nb = await tx.stockBatch.create({
            data: {
              warehouseId,
              productId: product.id,
              batchNo,
              qty: units,
              expDate: exp.date,
              receivedAt: new Date(),
            },
          })
          existingBatches.push({ id: nb.id, productId: product.id, batchNo, qty: units, expDate: exp.date })
        }

        await tx.stockAdjustment.create({
          data: {
            warehouseId,
            productId: product.id,
            type: 'IN',
            qty: units,
            reason: `Opening stock import — batch ${batchNo}`,
            userId: auth.user.id,
          },
        })

        imported++
        totalUnits += units
      }
    })

    return Response.json({ imported, totalUnits, skipped, warnings })
  } catch (e) {
    console.error(e)
    return jsonError('Opening stock import failed', 500)
  }
}
