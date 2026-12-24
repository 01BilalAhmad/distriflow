import { db } from '@/lib/db'
import { jsonError } from '@/lib/dms-scope'
import { requireUser, tenantMismatch } from '@/lib/api-auth'

/** Edit outlet — basic info + Filer/Non-Filer tax status + NTN + CNIC + visit days + route booker assignment.
 *  Task 145: shop ki LOCATION is endpoint se change NAHI hoti jab wo pehle se set ho (LOCK) —
 *  location update ka single rasta /api/outlets/[id]/location (admin + booker GPS) hai. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    // Task 95: identity cookie se (pehle bilkul unauthenticated tha)
    const auth = await requireUser(req)
    if ('error' in auth) return auth.error
    const user = auth.user

    const { id } = await params
    const body = await req.json()
    // Task 143-d: lat/lng bhi — edit dialog se GPS capture ho kar save ho sake
    const { name, ownerName, phone, address, city, channel, creditDays, creditLimit, ntn, cnic, filerStatus, visitDays, salesmanId, lat, lng } = body

    const existing = await db.outlet.findUnique({ where: { id } })
    if (!existing) return jsonError('Outlet not found', 404)
    // Task 95: tenant ownership — outlet usi distributor ka hona chahiye
    const tm = await tenantMismatch(user, existing.distributorId)
    if (tm) return tm
    if (!name || !String(name).trim()) return jsonError('Outlet name required hai')

    // Task 68 fix: form khali NTN/CNIC null bhejta hai — String(null) = "null" string ban kar save ho raha tha
    const nextNtn = ntn !== undefined ? cleanNullable(ntn) : cleanNullable(existing.ntn)
    let nextStatus = existing.filerStatus
    if (filerStatus === 'FILER' || filerStatus === 'NON_FILER') nextStatus = filerStatus
    else if (ntn !== undefined && nextNtn) nextStatus = 'FILER' // NTN add hua to Filer default

    // Task 143-d: GPS location — dono coordinates valid hon tabhi save (half-update avoid);
    // undefined ya invalid = existing unchanged
    // Task 145: LOCATION LOCK — location ek dafa set = LOCKED. Edit dialog / PATCH se
    // change NAHI hoti (booker/admin koi nahi) — sirf /api/outlets/[id]/location se,
    // jo booker ki aaj ki order/check-in GPS ke sath ADMIN-only update karta hai.
    const latN = Number(lat)
    const lngN = Number(lng)
    const gpsValid =
      lat !== undefined && lng !== undefined &&
      Number.isFinite(latN) && Number.isFinite(lngN) &&
      Math.abs(latN) <= 90 && Math.abs(lngN) <= 180
    const locLocked = existing.lat != null && existing.lng != null

    const outlet = await db.outlet.update({
      where: { id },
      data: {
        name: String(name).trim(),
        ownerName: ownerName !== undefined ? (ownerName || null) : existing.ownerName,
        phone: phone !== undefined ? (phone || null) : existing.phone,
        address: address !== undefined ? (address || null) : existing.address,
        city: city || existing.city,
        channel: channel || existing.channel,
        creditDays: creditDays != null ? (Number(creditDays) || existing.creditDays) : existing.creditDays,
        // Task 98: credit limit — undefined = unchanged; 0 = no limit
        creditLimit: creditLimit !== undefined ? Math.max(0, Number(creditLimit) || 0) : existing.creditLimit,
        ntn: nextNtn,
        cnic: cnic !== undefined ? cleanNullable(cnic) : cleanNullable(existing.cnic),
        filerStatus: nextStatus,
        visitDays: visitDays !== undefined ? sanitizeVisitDays(visitDays) : existing.visitDays,
        // Task 68: shop ko order booker ko assign — '' ya null = unassigned (kisi ke route par nahi)
        salesmanId: salesmanId !== undefined ? (salesmanId || null) : existing.salesmanId,
        lat: locLocked ? existing.lat : (gpsValid ? latN : existing.lat),
        lng: locLocked ? existing.lng : (gpsValid ? lngN : existing.lng),
      },
    })
    return Response.json({ outlet, locationLocked: locLocked })
  } catch (e) {
    console.error(e)
    return jsonError('Outlet update failed', 500)
  }
}

/** null/undefined/"null"/"undefined"/"" sab -> null (Task 68 fix: String(null) = "null" string DB mein save ho raha tha) */
function cleanNullable(v: unknown): string | null {
  if (v === undefined || v === null) return null
  const s = String(v).trim()
  return !s || s === 'null' || s === 'undefined' ? null : s
}

const DAY_CODES = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const

/** "mon,wed,,xyz" -> "MON,WED" (invalid/empty codes drop) */
function sanitizeVisitDays(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const days = raw.split(',').map((d) => d.trim().toUpperCase()).filter((d) => (DAY_CODES as readonly string[]).includes(d))
  return Array.from(new Set(days)).join(',')
}
