'use client'

import { useEffect, useRef, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Skeleton } from '@/components/ui/skeleton'
import { useDMS, saveSession } from '@/lib/dms-store'
import { api } from '@/lib/dms-api'
import { Loader2, Save, Store, Receipt, Phone, Percent, MapPin, Route, CalendarOff, Store as StoreIcon2, KeyRound, Upload, Trash2 } from 'lucide-react'
import { toast } from '@/hooks/use-toast'
import { bustPrintLogoCache } from './print-logo'

/**
 * Task 78 — SETTINGS PAGE (user: "setting page bnao Jahan ya sb chezain manage ki ja skin
 * or wahan pr Distributor Number name distribution name ko update kia jay sky").
 *
 * 3 sections:
 *  1. Distributor Profile — Distribution (business) name + Distributor name + Cell number +
 *     Address + City. Ye wahi fields hain jo BILL PRINT ke header par is order mein chapte
 *     hain: Name → Address → Cell No (user: "pehly Name us k nichy Address or fr Cell No").
 *     Storage: businessName/city → DistributorProfile, name/phone → User,
 *     address → AppSetting KV (distributorAddress — zero migration).
 *  2. Bill & Tax — Filer/Non-Filer advance tax rates + GST on/off + GST rate
 *     (yehi rates order booking + purchase invoice use karte hain).
 *  3. Journey Plan (PJP) — Task 82: Jumma OFF day + Unplanned orders (booker app ke
 *     auto-route controls — AppSetting KV: pjpFridayOff / pjpUnplannedEnabled).
 */

/** Task 179 — image ko print-safe data URL banata hai: 400px resize (PNG, transparency
 *  qaim), bara nikla to white-bg JPEG 0.9 — server limit (500KB) kabhi na tootay */
async function fileToLogoDataUrl(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|jpg|webp|gif)$/i.test(file.type)) {
    throw new Error('PNG / JPG / WebP image select karein')
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Image 5MB se choti ho')
  }
  const img = await new Promise<HTMLImageElement>((res, rej) => {
    const url = URL.createObjectURL(file)
    const el = new Image()
    el.onload = () => { URL.revokeObjectURL(url); res(el) }
    el.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Image load failed')) }
    el.src = url
  })
  const MAX = 400
  const scale = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight))
  const w = Math.max(1, Math.round(img.naturalWidth * scale))
  const h = Math.max(1, Math.round(img.naturalHeight * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas not supported')
  ctx.drawImage(img, 0, 0, w, h)
  let out = canvas.toDataURL('image/png')
  if (out.length > 450_000) {
    const c2 = document.createElement('canvas')
    c2.width = w
    c2.height = h
    const ctx2 = c2.getContext('2d')
    if (ctx2) {
      ctx2.fillStyle = '#ffffff'
      ctx2.fillRect(0, 0, w, h)
      ctx2.drawImage(img, 0, 0, w, h)
      out = c2.toDataURL('image/jpeg', 0.9)
    }
  }
  if (out.length > 500_000) throw new Error('Logo bohat bara hai — thori choti image use karein')
  return out
}

interface ProfileForm {
  businessName: string
  distributorName: string
  phone: string
  address: string
  city: string
}

interface TaxForm {
  filerTaxRate: string
  nonFilerTaxRate: string
  gstEnabled: boolean
  gstRate: string
}

interface PjpForm {
  fridayOff: boolean
  unplannedEnabled: boolean
}

export function SettingsView() {
  const user = useDMS((s) => s.user)
  const setUser = useDMS((s) => s.setUser)
  const [loading, setLoading] = useState(true)
  const [savingProfile, setSavingProfile] = useState(false)
  const [savingTax, setSavingTax] = useState(false)
  const [savingPjp, setSavingPjp] = useState(false)
  // Task 129 — Change Password (sab roles; MEGA_ADMIN ke liye Settings ka main card)
  const [pw, setPw] = useState({ current: '', next: '', confirm: '' })
  const [savingPw, setSavingPw] = useState(false)
  const isMega = user?.role === 'MEGA_ADMIN'
  const [profile, setProfile] = useState<ProfileForm>({ businessName: '', distributorName: '', phone: '', address: '', city: '' })
  const [tax, setTax] = useState<TaxForm>({ filerTaxRate: '0.5', nonFilerTaxRate: '2.5', gstEnabled: true, gstRate: '18' })
  const [pjp, setPjp] = useState<PjpForm>({ fridayOff: true, unplannedEnabled: true })
  // Task 179 — print logo (AppSetting KV printLogo, data URL)
  const [logo, setLogo] = useState('')
  const [logoBusy, setLogoBusy] = useState(false)
  const logoInputRef = useRef<HTMLInputElement | null>(null)

  async function load() {
    if (!user) return
    // Task 129 — MEGA_ADMIN ki distributor settings nahi hotin (GET 500 na de) — usay sirf password card
    if (user.role !== 'DISTRIBUTOR') {
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const res = await api<{
        settings: { filerTaxRate: number; nonFilerTaxRate: number; gstEnabled: boolean; gstRate: number }
        pjp: { fridayOff: boolean; unplannedEnabled: boolean }
        profile: { distributorName: string; phone: string; businessName: string; city: string; address: string; logo?: string }
      }>(`/api/settings?userId=${user.id}`)
      setProfile({
        businessName: res.profile.businessName ?? '',
        distributorName: res.profile.distributorName ?? '',
        phone: res.profile.phone ?? '',
        address: res.profile.address ?? '',
        city: res.profile.city ?? '',
      })
      setLogo(typeof res.profile.logo === 'string' && res.profile.logo.startsWith('data:image/') ? res.profile.logo : '')
      setTax({
        filerTaxRate: String(res.settings.filerTaxRate),
        nonFilerTaxRate: String(res.settings.nonFilerTaxRate),
        gstEnabled: res.settings.gstEnabled,
        gstRate: String(res.settings.gstRate),
      })
      setPjp({
        fridayOff: res.pjp?.fridayOff ?? true,
        unplannedEnabled: res.pjp?.unplannedEnabled ?? true,
      })
    } catch (e) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Settings load failed', variant: 'destructive' })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [user])

  /** Task 179 — logo upload: file -> resize -> PUT settings {logo} -> print cache bust */
  async function onLogoFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    e.target.value = '' // same file dobara select ho to bhi onChange chale
    if (!f || !user) return
    setLogoBusy(true)
    try {
      const dataUrl = await fileToLogoDataUrl(f)
      await api('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ userId: user.id, logo: dataUrl }),
      })
      setLogo(dataUrl)
      bustPrintLogoCache()
      toast({ title: 'Logo Save ✓', description: 'Ab print header (Stock Report / Ledger / Load Form) par yahi logo chapta hai' })
    } catch (err) {
      toast({ title: 'Error', description: err instanceof Error ? err.message : 'Logo upload failed', variant: 'destructive' })
    } finally {
      setLogoBusy(false)
    }
  }

  async function removeLogo() {
    if (!user || !logo) return
    setLogoBusy(true)
    try {
      await api('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ userId: user.id, logo: '' }),
      })
      setLogo('')
      bustPrintLogoCache()
      toast({ title: 'Logo Remove ✓', description: 'Print header par pehle wala initials box wapas aa gaya' })
    } catch (err) {
      toast({ title: 'Error', description: err instanceof Error ? err.message : 'Logo remove failed', variant: 'destructive' })
    } finally {
      setLogoBusy(false)
    }
  }

  async function saveProfile() {
    if (!user) return
    if (!profile.businessName.trim()) {
      toast({ title: 'Distribution ka naam khali hai', variant: 'destructive' })
      return
    }
    if (!profile.distributorName.trim()) {
      toast({ title: 'Distributor ka naam khali hai', variant: 'destructive' })
      return
    }
    setSavingProfile(true)
    try {
      const res = await api<{ profile: ProfileForm }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          userId: user.id,
          businessName: profile.businessName.trim(),
          distributorName: profile.distributorName.trim(),
          phone: profile.phone.trim(),
          address: profile.address.trim(),
          city: profile.city.trim(),
        }),
      })
      setProfile((p) => ({
        ...p,
        businessName: res.profile.businessName ?? p.businessName,
        distributorName: res.profile.distributorName ?? p.distributorName,
        phone: res.profile.phone ?? p.phone,
        address: res.profile.address ?? p.address,
        city: res.profile.city ?? p.city,
      }))
      // Sidebar/topbar ka naam + phone live update (localStorage session bhi)
      const next = { ...user, name: res.profile.distributorName || user.name, phone: res.profile.phone || null }
      setUser(next)
      saveSession(next)
      toast({ title: 'Profile Save ✓', description: 'Ab naya print Name → Address → Cell No ke sath aayega' })
    } catch (e) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Save failed', variant: 'destructive' })
    } finally {
      setSavingProfile(false)
    }
  }

  async function saveTax() {
    if (!user) return
    const fr = Number(tax.filerTaxRate)
    const nr = Number(tax.nonFilerTaxRate)
    const gr = Number(tax.gstRate)
    if (!Number.isFinite(fr) || fr < 0 || fr > 100 || !Number.isFinite(nr) || nr < 0 || nr > 100) {
      toast({ title: 'Tax rates 0-100 ke beech hon', variant: 'destructive' })
      return
    }
    if (tax.gstEnabled && (!Number.isFinite(gr) || gr < 0 || gr > 100)) {
      toast({ title: 'GST rate 0-100 ke beech hon', variant: 'destructive' })
      return
    }
    setSavingTax(true)
    try {
      const res = await api<{ settings: { filerTaxRate: number; nonFilerTaxRate: number; gstEnabled: boolean; gstRate: number } }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          userId: user.id,
          filerTaxRate: fr,
          nonFilerTaxRate: nr,
          gstEnabled: tax.gstEnabled,
          gstRate: gr,
        }),
      })
      setTax({
        filerTaxRate: String(res.settings.filerTaxRate),
        nonFilerTaxRate: String(res.settings.nonFilerTaxRate),
        gstEnabled: res.settings.gstEnabled,
        gstRate: String(res.settings.gstRate),
      })
      toast({ title: 'Tax Settings Save ✓', description: 'Naye orders isi rate se book honge' })
    } catch (e) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Save failed', variant: 'destructive' })
    } finally {
      setSavingTax(false)
    }
  }

  async function savePjp() {
    if (!user) return
    setSavingPjp(true)
    try {
      const res = await api<{ pjp: PjpForm }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          userId: user.id,
          pjpFridayOff: pjp.fridayOff,
          pjpUnplannedEnabled: pjp.unplannedEnabled,
        }),
      })
      setPjp({ fridayOff: res.pjp.fridayOff, unplannedEnabled: res.pjp.unplannedEnabled })
      toast({
        title: 'PJP Settings Save ✓',
        description: `Jumma ${res.pjp.fridayOff ? 'OFF (chhutti)' : 'ON (working day)'} • Unplanned orders ${res.pjp.unplannedEnabled ? 'ON' : 'OFF'}`,
      })
    } catch (e) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Save failed', variant: 'destructive' })
    } finally {
      setSavingPjp(false)
    }
  }

  async function savePassword() {
    if (!user) return
    if (!pw.current || !pw.next || !pw.confirm) {
      toast({ title: 'Tamam fields bharein', variant: 'destructive' })
      return
    }
    if (pw.next.length < 8) {
      toast({ title: 'Naya password kam az kam 8 characters ka ho', variant: 'destructive' })
      return
    }
    if (pw.next !== pw.confirm) {
      toast({ title: 'New password aur Confirm same nahi hain', variant: 'destructive' })
      return
    }
    if (pw.next === pw.current) {
      toast({ title: 'Naya password purane password jaisa nahi ho sakta', variant: 'destructive' })
      return
    }
    setSavingPw(true)
    try {
      await api<{ ok: boolean }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword: pw.current, newPassword: pw.next }),
      })
      setPw({ current: '', next: '', confirm: '' })
      toast({ title: 'Password Change ✓', description: 'Naya password ab se login ke liye active hai' })
    } catch (e) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Password change failed', variant: 'destructive' })
    } finally {
      setSavingPw(false)
    }
  }

  if (loading) {
    return (
      <div className="flex h-full min-h-0 flex-col gap-3">
        <div><Skeleton className="h-7 w-48" /><Skeleton className="mt-1.5 h-4 w-72" /></div>
        <div className="grid gap-3 lg:grid-cols-2">{[...Array(2)].map((_, i) => <Skeleton key={i} className="h-72" />)}</div>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto pr-0.5">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Settings</h2>
        <p className="text-sm text-slate-500">{isMega ? 'Mega Admin account — apna password yahan se change karein' : 'Distributor profile, bill print aur tax rates — sab kuch aik jagah'}</p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* ===== Task 129: Change Password — sab roles (MEGA_ADMIN ka main card) ===== */}
        <Card className="border-slate-200 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base text-slate-900">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100"><KeyRound className="h-4 w-4 text-amber-600" /></span>
              Change Password
            </CardTitle>
            <CardDescription>Apna password change karein — naya password kam az kam 8 characters ka ho aur strong rakhein</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3.5">
            <div className="space-y-1.5">
              <Label htmlFor="pwCurrent">Current Password</Label>
              <Input id="pwCurrent" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw((p) => ({ ...p, current: e.target.value }))} placeholder="Abhi wala password" />
            </div>
            <div className="grid gap-3.5 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="pwNew">New Password</Label>
                <Input id="pwNew" type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw((p) => ({ ...p, next: e.target.value }))} placeholder="Kam az kam 8 characters" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pwConfirm">Confirm New Password</Label>
                <Input id="pwConfirm" type="password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw((p) => ({ ...p, confirm: e.target.value }))} placeholder="Naya password dobara likhein" />
              </div>
            </div>
            <Button onClick={savePassword} disabled={savingPw} className="w-full bg-amber-600 hover:bg-amber-700">
              {savingPw ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <KeyRound className="h-4 w-4 mr-1.5" />}
              Password Change Karein
            </Button>
          </CardContent>
        </Card>

        {!isMega && (<>
        {/* ===== Distributor Profile — bill print ke naam/cell ===== */}
        <Card className="border-slate-200 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base text-slate-900">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100"><Store className="h-4 w-4 text-emerald-600" /></span>
              Distributor Profile
            </CardTitle>
            <CardDescription>
              Ye details <b>bill print</b> ke header par chapte hain — Name ke neeche Address, phir &ldquo;Cell No:&rdquo;
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3.5">
            <div className="space-y-1.5">
              <Label htmlFor="businessName">Distribution (Business) Name</Label>
              <Input id="businessName" value={profile.businessName} onChange={(e) => setProfile((p) => ({ ...p, businessName: e.target.value }))} placeholder="e.g. Al-Falah Traders" />
            </div>
            <div className="grid gap-3.5 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="distributorName">Distributor Name</Label>
                <Input id="distributorName" value={profile.distributorName} onChange={(e) => setProfile((p) => ({ ...p, distributorName: e.target.value }))} placeholder="e.g. Ahmed Bhai" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="phone" className="flex items-center gap-1.5"><Phone className="h-3.5 w-3.5 text-slate-400" />Cell Number</Label>
                <Input id="phone" value={profile.phone} onChange={(e) => setProfile((p) => ({ ...p, phone: e.target.value }))} placeholder="03001234567" inputMode="tel" />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="address" className="flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5 text-slate-400" />Address</Label>
              <Input id="address" value={profile.address} onChange={(e) => setProfile((p) => ({ ...p, address: e.target.value }))} placeholder="e.g. Main Bazar Road, Near Jamia Masjid" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="city">City</Label>
              <Input id="city" value={profile.city} onChange={(e) => setProfile((p) => ({ ...p, city: e.target.value }))} placeholder="e.g. KhanPur" />
            </div>
            {/* Task 179: Print Logo — Settings se upload, print header par chapta hai */}
            <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
              <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-md border-2 border-emerald-600 bg-white">
                {logo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={logo} alt="Print logo" className="h-full w-full object-contain" />
                ) : (
                  <Store className="h-6 w-6 text-slate-300" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-slate-800">Print Logo</p>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Apna company logo upload karein — Stock Report, Ledger aur Load Form ke header mein
                  initials box ki jagah <b>yahi logo</b> chapta hai. PNG / JPG (400px tak auto-resize).
                </p>
              </div>
              <div className="flex shrink-0 flex-col gap-1.5">
                <Button type="button" size="sm" variant="outline" className="h-8 border-emerald-300 text-emerald-700" disabled={logoBusy} onClick={() => logoInputRef.current?.click()}>
                  {logoBusy ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Upload className="h-3.5 w-3.5 mr-1" />}
                  {logo ? 'Change' : 'Upload'}
                </Button>
                {logo && (
                  <Button type="button" size="sm" variant="outline" className="h-8 border-rose-200 text-rose-600" disabled={logoBusy} onClick={removeLogo}>
                    <Trash2 className="h-3.5 w-3.5 mr-1" />
                    Remove
                  </Button>
                )}
              </div>
              <input ref={logoInputRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={onLogoFile} />
            </div>
            <Button onClick={saveProfile} disabled={savingProfile} className="w-full bg-emerald-600 hover:bg-emerald-700">
              {savingProfile ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Save className="h-4 w-4 mr-1.5" />}
              Profile Save Karein
            </Button>
          </CardContent>
        </Card>

        {/* ===== Bill & Tax — advance tax rates + GST ===== */}
        <Card className="border-slate-200 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base text-slate-900">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-100"><Receipt className="h-4 w-4 text-blue-600" /></span>
              Bill &amp; Tax Settings
            </CardTitle>
            <CardDescription>Advance tax (236H) ke rates aur GST — naye orders/purchase invoices isi se compute honge</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3.5">
            <div className="grid gap-3.5 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="filerRate" className="flex items-center gap-1.5"><Percent className="h-3.5 w-3.5 text-slate-400" />Filer Rate %</Label>
                <Input id="filerRate" type="number" min={0} max={100} step="0.01" value={tax.filerTaxRate} onChange={(e) => setTax((t) => ({ ...t, filerTaxRate: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="nonFilerRate">Non-Filer Rate %</Label>
                <Input id="nonFilerRate" type="number" min={0} max={100} step="0.01" value={tax.nonFilerTaxRate} onChange={(e) => setTax((t) => ({ ...t, nonFilerTaxRate: e.target.value }))} />
              </div>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-slate-200 p-3">
              <div>
                <p className="text-sm font-semibold text-slate-800">GST (Sales Tax)</p>
                <p className="text-xs text-slate-500">Bills par GST calculation on/off</p>
              </div>
              <Switch checked={tax.gstEnabled} onCheckedChange={(on) => setTax((t) => ({ ...t, gstEnabled: on }))} />
            </div>
            {tax.gstEnabled && (
              <div className="space-y-1.5">
                <Label htmlFor="gstRate">GST Rate %</Label>
                <Input id="gstRate" type="number" min={0} max={100} step="0.01" value={tax.gstRate} onChange={(e) => setTax((t) => ({ ...t, gstRate: e.target.value }))} />
              </div>
            )}
            <Button onClick={saveTax} disabled={savingTax} className="w-full bg-slate-800 hover:bg-slate-900 text-white">
              {savingTax ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Save className="h-4 w-4 mr-1.5" />}
              Tax Settings Save Karein
            </Button>
          </CardContent>
        </Card>

        {/* ===== Journey Plan (PJP) — Task 82 route controls ===== */}
        <Card className="border-slate-200 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base text-slate-900">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-100"><Route className="h-4 w-4 text-violet-600" /></span>
              Journey Plan (PJP) — Route Controls
            </CardTitle>
            <CardDescription>
              Booker ki route <b>AUTO</b> hai — shop pe booker + din assign karein (Shops page), wo shop usi din booker ko nazar aayegi. Neeche ke 2 switch poore system par lagte hain (UI + backend dono).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3.5">
            <div className="flex items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 p-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-800 flex items-center gap-1.5"><CalendarOff className="h-4 w-4 text-rose-600 shrink-0" />Jumma OFF Day</p>
                <p className="text-xs text-slate-500 leading-relaxed mt-0.5">
                  <b>ON</b> = Jumma chhutti — route nahi, booker sirf Unplanned shops par order bana sakta hai (roz wali shops bhi nahi dikhengi).<br />
                  <b>OFF</b> = Jumma bhi working day — FRI wali shops + roz wali shops normal dikhengi.
                </p>
              </div>
              <Switch checked={pjp.fridayOff} onCheckedChange={(on) => setPjp((s) => ({ ...s, fridayOff: on }))} />
            </div>
            <div className="flex items-center justify-between gap-3 rounded-lg border border-violet-200 bg-violet-50 p-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-800 flex items-center gap-1.5"><StoreIcon2 className="h-4 w-4 text-violet-600 shrink-0" />Unplanned Orders</p>
                <p className="text-xs text-slate-500 leading-relaxed mt-0.5">
                  <b>ON</b> = booker route ki bahar shop ka order bana sakta hai ("Unplanned Shop" button) — KPO ko manual bill nahi banana parega.<br />
                  <b>OFF</b> = sirf route shops par order hoga — unplanned button bhi gayab aur backend bhi reject karega.
                </p>
              </div>
              <Switch checked={pjp.unplannedEnabled} onCheckedChange={(on) => setPjp((s) => ({ ...s, unplannedEnabled: on }))} />
            </div>
            <Button onClick={savePjp} disabled={savingPjp} className="w-full bg-violet-600 hover:bg-violet-700 text-white">
              {savingPjp ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Save className="h-4 w-4 mr-1.5" />}
              PJP Settings Save Karein
            </Button>
          </CardContent>
        </Card>
        </>)}
      </div>
    </div>
  )
}
