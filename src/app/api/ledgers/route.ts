import { db } from '@/lib/db'
import { jsonError, megaBlocked } from '@/lib/dms-scope'
import { requireUser } from '@/lib/api-auth'

/**
 * GET /api/ledgers?userId=&outletId= — shop keepers ledger (udhaar khata).
 * Without outletId: all scoped outlets with debit/credit/balance aggregates.
 * With outletId: full entry history with running balance.
 */
export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url)
    const outletId = searchParams.get('outletId')

    // Task 95: identity cookie se (userId param IGNORE — IDOR band)
    const auth = await requireUser(req)
    if ('error' in auth) return auth.error
    const user = auth.user
    const mb = megaBlocked(user.role)
    if (mb) return mb

    // Scope outlets by role
    let outletWhere: Record<string, unknown> = {}
    if (user.role === 'SALESMAN') outletWhere = { salesmanId: user.id }
    else outletWhere = { distributorId: user.profile?.id }

    if (outletId) {
      const outlet = await db.outlet.findFirst({ where: { id: outletId, ...outletWhere } })
      if (!outlet) return jsonError('Outlet not found', 404)

      const entries = await db.outletLedger.findMany({
        where: { outletId },
        orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
      })
      let running = 0
      const rows = entries.map((e) => {
        running += e.type === 'DEBIT' ? e.amount : -e.amount
        return {
          id: e.id,
          date: new Date(e.date).toISOString(),
          type: e.type,
          refType: e.refType,
          refNo: e.refNo,
          note: e.note,
          debit: e.type === 'DEBIT' ? e.amount : 0,
          credit: e.type === 'CREDIT' ? e.amount : 0,
          balance: Math.round(running * 100) / 100,
        }
      })

      return Response.json({
        outlet: {
          id: outlet.id, name: outlet.name, code: outlet.code, city: outlet.city,
          channel: outlet.channel, creditDays: outlet.creditDays,
          // Task 98: credit khata context
          creditLimit: outlet.creditLimit,
          creditStatus: outlet.creditLimit > 0
            ? (running > outlet.creditLimit ? 'OVER' : (running / outlet.creditLimit) >= 0.8 ? 'NEAR' : 'OK')
            : 'NONE',
        },
        balance: Math.round(running * 100) / 100,
        entries: rows.reverse(), // newest first for UI
      })
    }

    const outlets = await db.outlet.findMany({
      where: outletWhere,
      include: { ledgerEntries: true, distributor: { select: { businessName: true } } },
      orderBy: { name: 'asc' },
    })

    const rows = outlets.map((o) => {
      const debit = o.ledgerEntries.filter((e) => e.type === 'DEBIT').reduce((s, e) => s + e.amount, 0)
      const credit = o.ledgerEntries.filter((e) => e.type === 'CREDIT').reduce((s, e) => s + e.amount, 0)
      return {
        outletId: o.id,
        name: o.name,
        code: o.code,
        city: o.city,
        channel: o.channel,
        distributorName: o.distributor.businessName,
        entries: o.ledgerEntries.length,
        lastEntryAt: o.ledgerEntries.length
          ? new Date(o.ledgerEntries.reduce((a, b) => (a.date > b.date ? a : b)).date).toISOString()
          : null,
        debit: Math.round(debit * 100) / 100,
        credit: Math.round(credit * 100) / 100,
        balance: Math.round((debit - credit) * 100) / 100,
      }
    })

    return Response.json({
      ledgers: rows,
      totals: {
        outstanding: Math.round(rows.reduce((s, r) => s + Math.max(0, r.balance), 0) * 100) / 100,
        shopsWithUdhaar: rows.filter((r) => r.balance > 0.01).length,
        totalShops: rows.length,
      },
    })
  } catch (e) {
    console.error(e)
    return jsonError('Ledgers load failed', 500)
  }
}

interface OutletOpeningBody {
  outletId?: string
  direction?: 'DEBIT' | 'CREDIT' // DEBIT = shop se udhaar lena hy (receivable) | CREDIT = shop ne advance diya
  amount?: number
  note?: string
  date?: string
}

/**
 * POST /api/ledgers — Task 155: OUTLET OPENING BALANCE (purana khata system mein le aao).
 * OutletLedger.refType 'OPENING' (schema pehle se planned tha) — pehle din ka udhaar ya
 * advance jo system se pehle ka hai. DEBIT = receivable barhta hai, CREDIT = advance.
 */
export async function POST(req: Request) {
  try {
    const auth = await requireUser(req)
    if ('error' in auth) return auth.error
    const user = auth.user
    const mb = megaBlocked(user.role)
    if (mb) return mb
    if (user.role !== 'DISTRIBUTOR' || !user.profile) {
      return jsonError('Sirf Distributor apni shops ka opening balance daal sakta hai', 403)
    }

    const b = await req.json() as OutletOpeningBody
    const amount = Number(b.amount ?? 0)
    if (!b.outletId) return jsonError('Outlet select karein')
    if (b.direction !== 'DEBIT' && b.direction !== 'CREDIT') return jsonError('Direction select karein (udhaar ya advance)')
    if (!Number.isFinite(amount) || amount <= 0) return jsonError('Amount 0 se bara hona chahiye')

    const outlet = await db.outlet.findFirst({
      where: { id: b.outletId, distributorId: user.profile.id },
    })
    if (!outlet) return jsonError('Outlet nahi mila (ya aap ka nahi hai)', 404)

    const entry = await db.outletLedger.create({
      data: {
        outletId: outlet.id,
        date: b.date ? new Date(b.date) : new Date(),
        type: b.direction, // DEBIT | CREDIT
        amount,
        refType: 'OPENING',
        refNo: 'OPENING',
        note: b.note?.trim() || 'Opening balance (system se pehle ka khata)',
      },
    })

    return Response.json({ entry: { id: entry.id } })
  } catch (e) {
    console.error(e)
    return jsonError('Opening balance failed', 500)
  }
}
