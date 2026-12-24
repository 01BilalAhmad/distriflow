import { db } from '@/lib/db'
import { jsonError, megaBlocked } from '@/lib/dms-scope'
import { requireUser } from '@/lib/api-auth'

/**
 * Task 146: SHOP DATA EXPORT — saari shops ka poora data ek CSV file mein.
 * User: "shop ka sara data export krny ka option to do plz jis main shop code name or
 * baki sb jo shop k related hy"
 *
 * GET /api/outlets/export -> text/csv (attachment, Excel-ready BOM + CRLF)
 * Scope: SALESMAN = apni shops, Distributor/Admin = apne tenant ki saari shops (MEGA blocked).
 *
 * Columns: code, code4, name, owner, phone, address, city, channel, GPS (lat/lng/set),
 * credit days/limit, udhaar balance, advance, NTN/CNIC/filer, visit days, active,
 * approval status, tagged-by (booker), orderbooker, distributor, total orders + value,
 * registered-on. (Location LOCK rule ki wajah se lat/lng export hona zaroori —
 * admin apne records ke liye backup rakh sakta hai, par edit sirf Coverage page se.)
 */

const DAY_LABELS: Record<string, string> = {
  MON: 'Mon', TUE: 'Tue', WED: 'Wed', THU: 'Thu', FRI: 'Fri', SAT: 'Sat', SUN: 'Sun',
}

/** CSV cell escape — comma/quote/newline ho to double-quote wrap (recovery-view wala pattern) */
function esc(v: unknown): string {
  const s = String(v ?? '')
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function fmtDate(iso: Date | null): string {
  if (!iso) return ''
  return new Date(iso).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })
}

/** "MON,WED" -> "Mon, Wed" | "" -> "Roz (har din)" */
function fmtVisitDays(raw: string): string {
  if (!raw) return 'Roz (har din)'
  return raw.split(',').map((d) => DAY_LABELS[d.trim()] ?? d.trim()).join(', ')
}

export async function GET(req: Request) {
  try {
    const auth = await requireUser(req)
    if ('error' in auth) return auth.error
    const user = auth.user
    const mb = megaBlocked(user.role)
    if (mb) return mb

    const where =
      user.role === 'SALESMAN'
        ? { salesmanId: user.id }
        : { distributorId: user.profile?.id }

    const outlets = await db.outlet.findMany({
      where,
      include: {
        distributor: { select: { businessName: true } },
        salesman: { select: { name: true } },
        // Task 149: sale = sirf SETTLED bills (DELIVERED / PARTIALLY_DELIVERED) —
        // CANCELLED aur abhi unsettled (CONFIRMED/PROCESSING) bills count nahi
        orders: { where: { status: { in: ['DELIVERED', 'PARTIALLY_DELIVERED'] } }, select: { total: true } },
      },
      orderBy: { code: 'asc' },
    })

    const HEAD = [
      'Shop Code', 'Code4', 'Shop Name', 'Owner Name', 'Phone', 'Address', 'City', 'Channel',
      'GPS Lat', 'GPS Lng', 'GPS Set', 'Credit Days', 'Credit Limit (Rs)', 'Balance / Udhaar (Rs)', 'Advance (Rs)',
      'NTN', 'CNIC', 'Filer Status', 'Visit Days', 'Active', 'Approval Status', 'Tagged By (Booker)',
      'Orderbooker', 'Distributor', 'Settled Orders', 'Settled Sale Value (Rs)', 'Registered On',
    ]

    const rows = outlets.map((o) => {
      const hasGps = o.lat != null && o.lng != null
      return [
        o.code,
        o.code4 ?? '',
        o.name,
        o.ownerName ?? '',
        o.phone ?? '',
        o.address ?? '',
        o.city,
        o.channel,
        hasGps ? String(o.lat) : '',
        hasGps ? String(o.lng) : '',
        hasGps ? 'Yes' : 'No',
        String(o.creditDays),
        (o.creditLimit ?? 0).toFixed(2),
        (o.balance ?? 0).toFixed(2),
        (o.advanceBalance ?? 0).toFixed(2),
        o.ntn ?? '',
        o.cnic ?? '',
        o.filerStatus,
        fmtVisitDays(o.visitDays),
        o.isActive ? 'Yes' : 'No',
        o.status,
        o.taggedByName ?? '',
        o.salesman?.name ?? '',
        o.distributor.businessName,
        String(o.orders.length),
        o.orders.reduce((s, x) => s + x.total, 0).toFixed(2),
        fmtDate(o.createdAt),
      ].map(esc).join(',')
    })

    const csv = `\uFEFF${[HEAD.join(','), ...rows].join('\r\n')}\r\n`
    const filename = `shops-export-${new Date().toISOString().slice(0, 10)}.csv`

    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (e) {
    console.error('outlets/export failed:', e)
    return jsonError('Shop export failed', 500)
  }
}
