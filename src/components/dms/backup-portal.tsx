'use client'

/**
 * Task 142 — Automated Offsite Backups portal section (MEGA_ADMIN only).
 *
 * GitHub private repo (distriflow-backups) ke encrypted daily backup system ka
 * remote control, app ke andar hi:
 * - Releases list (date / size / GitHub link)
 * - "Backup Now" -> Daily Backup workflow dispatch + live status
 * - "Restore" -> naye/fresh DB par restore dispatch (SAFETY: workflow khud
 *   abort karta hai agar target DB khaali na ho)
 *
 * Token server-side env var me hota hai — yahan sirf API ke through baat hoti hai.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, Clock, Database, ExternalLink, KeyRound, Loader2, Play, RefreshCw, RotateCcw, ShieldCheck } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useToast } from '@/hooks/use-toast'

interface ReleaseRow {
  tag: string
  createdAt: string
  sizeBytes: number
  url: string
}

interface RunRow {
  id: number
  workflow: string
  status: string
  conclusion: string | null
  createdAt: string
  url: string
}

interface PortalData {
  configured: boolean
  repo: string
  schedule: string
  releases: ReleaseRow[]
  runs: { backup: RunRow | null; restore: RunRow | null }
}

function fmtSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${bytes} B`
}

function fmtDT(iso: string): string {
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function fmtAgo(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (mins < 1) return 'abhi'
  if (mins < 60) return `${mins} min pehle`
  const hrs = Math.round(mins / 60)
  if (hrs < 24) return `${hrs} ghante pehle`
  return `${Math.round(hrs / 24)} din pehle`
}

function runChip(run: RunRow | null): { label: string; cls: string; active: boolean } {
  if (!run) return { label: 'Abhi koi run nahi', cls: 'text-slate-500 bg-slate-100 border-slate-200', active: false }
  if (run.status === 'queued' || run.status === 'in_progress') {
    return { label: 'Chal raha hai...', cls: 'text-amber-800 bg-amber-50 border-amber-200', active: true }
  }
  if (run.conclusion === 'success') {
    return { label: 'PASS', cls: 'text-emerald-800 bg-emerald-50 border-emerald-200', active: false }
  }
  if (run.conclusion === 'failure') {
    return { label: 'FAIL', cls: 'text-red-800 bg-red-50 border-red-200', active: false }
  }
  return { label: run.conclusion ?? run.status, cls: 'text-slate-600 bg-slate-100 border-slate-200', active: false }
}

const URL_OK = /^postgres(ql)?:\/\//i

export function BackupPortal() {
  const { toast } = useToast()
  const [data, setData] = useState<PortalData | null>(null)
  const [loading, setLoading] = useState(true)
  const [runBusy, setRunBusy] = useState(false)

  // restore dialog state
  const [restoreOpen, setRestoreOpen] = useState(false)
  const [restoreTag, setRestoreTag] = useState('')
  const [restoreUrl, setRestoreUrl] = useState('')
  const [restoreConfirm, setRestoreConfirm] = useState('')
  const [restoreBusy, setRestoreBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/backup/github', { cache: 'no-store' })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Backup status load fail')
      const d: PortalData = await res.json()
      setData(d)
      if (d.releases.length > 0 && !restoreTag) setRestoreTag(d.releases[0].tag)
    } catch (e) {
      // first load par sirf console — page baqi bhi useful hai
      console.error('backup portal load:', e)
      setData((prev) => prev ?? { configured: false, repo: '', schedule: '', releases: [], runs: { backup: null, restore: null } })
    } finally {
      setLoading(false)
    }
  }, [restoreTag])

  useEffect(() => {
    load()
    // initial fetch only — restoreTag change par re-fetch nahi (RefreshCw/button se refresh hota hai)
  }, [load])

  // active run ke dauran live poll
  const active = data ? runChip(data.runs.backup).active || runChip(data.runs.restore).active : false
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  useEffect(() => {
    if (!active) {
      if (pollRef.current) clearInterval(pollRef.current)
      pollRef.current = null
      return
    }
    pollRef.current = setInterval(load, 6000)
    return () => {
      if (pollRef.current) clearInterval(pollRef.current)
    }
  }, [active, load])

  const runBackup = async () => {
    setRunBusy(true)
    try {
      const res = await fetch('/api/backup/github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run-backup' }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Backup start nahi hua')
      toast({ title: 'Backup start ho gaya', description: d.message })
      await load()
    } catch (e) {
      toast({ title: 'Backup start fail', description: e instanceof Error ? e.message : 'Unknown error', variant: 'destructive' })
    } finally {
      setRunBusy(false)
    }
  }

  const doRestore = async () => {
    if (!URL_OK.test(restoreUrl.trim()) || restoreConfirm !== 'RESTORE') return
    setRestoreBusy(true)
    try {
      const res = await fetch('/api/backup/github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'restore', targetUrl: restoreUrl.trim(), tag: restoreTag === 'latest' ? '' : restoreTag }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Restore start nahi hua')
      toast({ title: 'Restore start ho gaya', description: 'Status is page par live update hoga (~2-3 min)' })
      setRestoreOpen(false)
      setRestoreUrl('')
      setRestoreConfirm('')
      await load()
    } catch (e) {
      toast({ title: 'Restore start fail', description: e instanceof Error ? e.message : 'Unknown error', variant: 'destructive' })
    } finally {
      setRestoreBusy(false)
    }
  }

  if (loading) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-sm text-slate-400 flex items-center justify-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" /> Backup system status load ho raha hai...
        </CardContent>
      </Card>
    )
  }

  // Setup not done — Vercel env vars missing
  if (data && !data.configured) {
    return (
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center gap-2.5">
            <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-amber-500 to-orange-500 flex items-center justify-center shadow-md shadow-amber-500/25">
              <KeyRound className="h-5 w-5 text-white" />
            </div>
            <div>
              <CardTitle className="text-lg leading-tight">Automated Offsite Backups (GitHub)</CardTitle>
              <CardDescription>Setup adhoora hai — 2 environment variables add karein</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-start gap-3 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3">
            <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold">Server par GitHub token nahi mila</p>
              <p className="text-amber-800 leading-relaxed">
                Vercel Dashboard &rarr; DistriFlow project &rarr; Settings &rarr; Environment Variables mein ye 2 values add karein, phir redeploy karein:
              </p>
              <ul className="list-disc list-inside text-amber-800 font-mono text-xs space-y-1 mt-1">
                <li>GITHUB_BACKUP_TOKEN = GitHub PAT (repo scope)</li>
                <li>GITHUB_BACKUP_REPO = 01BilalAhmad/distriflow-backups</li>
              </ul>
              <p className="text-amber-700 text-xs pt-1">
                Jab tak ye setup nahi hota, daily backups GitHub Actions par chalte rehte hain (raat 02:00 PKT) — ye page sirf unhe control karne ke liye hai.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    )
  }

  if (!data) return null

  const backupChip = runChip(data.runs.backup)
  const restoreChip = runChip(data.runs.restore)
  const latest = data.releases[0] ?? null
  const restoreReady = URL_OK.test(restoreUrl.trim()) && restoreConfirm === 'RESTORE'

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5">
            <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-emerald-600 to-teal-500 flex items-center justify-center shadow-md shadow-emerald-600/25">
              <Database className="h-5 w-5 text-white" />
            </div>
            <div>
              <CardTitle className="text-lg leading-tight">Automated Offsite Backups (GitHub)</CardTitle>
              <CardDescription className="flex items-center gap-1.5 flex-wrap">
                <Clock className="h-3 w-3" /> {data.schedule} &middot; 40 din retention &middot; AES-256 encrypted
              </CardDescription>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button onClick={runBackup} disabled={runBusy || backupChip.active} className="bg-emerald-600 hover:bg-emerald-700">
              {runBusy || backupChip.active ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Play className="h-4 w-4 mr-2" />}
              {backupChip.active ? 'Backup chal raha hai...' : 'Backup Now'}
            </Button>
            <Button onClick={() => setRestoreOpen(true)} variant="outline" disabled={restoreChip.active}>
              {restoreChip.active ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <RotateCcw className="h-4 w-4 mr-2" />}
              Restore...
            </Button>
            <Button onClick={load} variant="ghost" size="icon" title="Refresh" aria-label="Refresh">
              <RefreshCw className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {/* status chips */}
        <div className="grid gap-2 sm:grid-cols-3">
          <div className="rounded-lg border px-3 py-2">
            <p className="text-[11px] uppercase tracking-wide text-slate-400 font-semibold">Last Backup</p>
            {latest ? (
              <p className="text-sm font-medium text-slate-700 mt-0.5 truncate" title={latest.tag}>
                {latest.tag.replace('backup-', '')} <span className="text-xs text-slate-400">({fmtSize(latest.sizeBytes)}, {fmtAgo(latest.createdAt)})</span>
              </p>
            ) : (
              <p className="text-sm text-slate-400 mt-0.5">Abhi koi backup nahi</p>
            )}
          </div>
          <div className="rounded-lg border px-3 py-2">
            <p className="text-[11px] uppercase tracking-wide text-slate-400 font-semibold">Restore Verified</p>
            <div className="mt-0.5">
              <Badge variant="outline" className={`${backupChip.cls} text-xs`}>
                {backupChip.active ? 'Test chal raha hai...' : backupChip.label}
              </Badge>
              <span className="text-xs text-slate-400 ml-2">har backup ke sath auto test</span>
            </div>
          </div>
          <div className="rounded-lg border px-3 py-2">
            <p className="text-[11px] uppercase tracking-wide text-slate-400 font-semibold">Restore Portal</p>
            <div className="mt-0.5">
              <Badge variant="outline" className={`${restoreChip.cls} text-xs`}>
                {restoreChip.active ? 'Restore chal raha hai...' : restoreChip.label}
              </Badge>
              <span className="text-xs text-slate-400 ml-2">fresh DB par hi hota hai</span>
            </div>
          </div>
        </div>

        {/* active run banner */}
        {(backupChip.active || restoreChip.active) && (
          <div className="flex items-center gap-2 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            <Loader2 className="h-4 w-4 animate-spin text-amber-600" />
            GitHub Actions par run chal raha hai — 2-3 minute me result yahan apne aap aajayega.
          </div>
        )}

        {/* releases table */}
        {data.releases.length === 0 ? (
          <div className="text-center py-6 text-slate-400 text-sm">Repo mein abhi koi backup release nahi — &quot;Backup Now&quot; se pehla backup banayein.</div>
        ) : (
          <div className="rounded-lg border overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs text-slate-500 uppercase tracking-wide">
                  <th className="px-3 py-2 font-semibold">Backup</th>
                  <th className="px-3 py-2 font-semibold">Size</th>
                  <th className="px-3 py-2 font-semibold">Banaya gaya</th>
                  <th className="px-3 py-2 font-semibold text-right">Files</th>
                </tr>
              </thead>
              <tbody>
                {data.releases.slice(0, 10).map((r, i) => (
                  <tr key={r.tag} className={i % 2 ? 'bg-slate-50/50' : ''}>
                    <td className="px-3 py-2 font-mono text-xs text-slate-700">{r.tag}</td>
                    <td className="px-3 py-2">
                      <Badge variant="outline" className="text-[11px]">
                        {fmtSize(r.sizeBytes)}
                      </Badge>
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-500">
                      {fmtDT(r.createdAt)} <span className="text-slate-400">({fmtAgo(r.createdAt)})</span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <a href={r.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-emerald-700 font-medium hover:text-emerald-900">
                        GitHub par <ExternalLink className="h-3 w-3" />
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex items-center gap-2 text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
          Backup files AES-256 encrypted hain — passphrase ke baghair koi nahi khol sakta. Restore sirf Mega Admin hi chala sakta hai, aur workflow khud abort ho jata hai agar target DB khaali na ho.
        </div>
      </CardContent>

      {/* Restore dialog */}
      <Dialog open={restoreOpen} onOpenChange={setRestoreOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <RotateCcw className="h-4 w-4 text-emerald-600" /> Restore into Fresh DB
            </DialogTitle>
            <DialogDescription>Backup ko naye (khaali) database mein utara jayega — production DB kabhi direct overwrite nahi hota.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid gap-1.5">
              <Label>Kaunsa backup</Label>
              <Select value={restoreTag || 'latest'} onValueChange={setRestoreTag}>
                <SelectTrigger>
                  <SelectValue placeholder="Backup select karein" />
                </SelectTrigger>
                <SelectContent>
                  {data.releases.slice(0, 10).map((r) => (
                    <SelectItem key={r.tag} value={r.tag}>
                      {r.tag} ({fmtSize(r.sizeBytes)})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label>Target DB URL (fresh/empty database)</Label>
              <Input
                value={restoreUrl}
                onChange={(e) => setRestoreUrl(e.target.value)}
                placeholder="postgresql://user:pass@ep-xxxx.neon.tech/neondb?sslmode=require"
                className="font-mono text-xs"
                autoComplete="off"
                spellCheck={false}
              />
              <p className="text-[11px] text-slate-400">
                Neon Console mein naya project/branch bana kar uska connection string paste karein. Pooled URL bhi chalega (portal khud direct bana lega).
              </p>
            </div>
            <div className="flex items-start gap-2 text-xs text-red-900 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              <AlertTriangle className="h-3.5 w-3.5 text-red-600 shrink-0 mt-0.5" />
              <span>
                Restore <b>sirf khaali DB</b> par hota hai — agar target mein pehle se data hua to workflow khud abort kar dega. Restore ke baad (agar production switch karna hai) Vercel mein DATABASE_URL isi naye DB ka kar dena.
              </span>
            </div>
            <div className="grid gap-1.5">
              <Label>
                Confirm karein — type karein: <span className="font-mono font-semibold">RESTORE</span>
              </Label>
              <Input value={restoreConfirm} onChange={(e) => setRestoreConfirm(e.target.value.toUpperCase())} placeholder="RESTORE" className="font-mono" autoComplete="off" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRestoreOpen(false)}>
              Cancel
            </Button>
            <Button onClick={doRestore} disabled={!restoreReady || restoreBusy} className="bg-emerald-600 hover:bg-emerald-700">
              {restoreBusy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <RotateCcw className="h-4 w-4 mr-2" />}
              {restoreBusy ? 'Start ho raha hai...' : 'Restore Start karein'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
