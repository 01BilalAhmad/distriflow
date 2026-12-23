import { requireUser } from '@/lib/api-auth'
import { jsonError } from '@/lib/dms-scope'
import {
  BACKUP_SCHEDULE_PK,
  backupRepo,
  backupToken,
  dispatchWorkflow,
  isBackupConfigured,
  listReleases,
  listRuns,
  sanitizeTargetUrl,
  setRestoreTargetSecret,
  WORKFLOW_BACKUP,
  WORKFLOW_RESTORE,
} from '@/lib/backup-portal'

/**
 * Task 142 — GitHub offsite backup portal API (MEGA_ADMIN only).
 *
 * Backup repo (01BilalAhmad/distriflow-backups) ke sath portal ka sara rumar:
 *
 * GET  /api/backup/github
 *   -> { configured, repo, schedule, releases[], runs: { backup, restore } }
 *   configured=false par releases/runs khaali aate hain (setup panel dikhana frontend ka kaam).
 *
 * POST /api/backup/github { action: 'run-backup' }
 *   -> Daily Backup workflow (backup.yml) dispatch — pg_dump -> encrypt -> release -> restore-test
 *
 * POST /api/backup/github { action: 'restore', targetUrl, tag? }
 *   -> targetUrl ko RESTORE_TARGET_URL secret me set (sealed box) kar ke Restore to
 *      Target DB workflow dispatch. Workflow SAFETY check karta hai (target khaali hona chahiye).
 */

export const dynamic = 'force-dynamic'

function requireMegaAdmin(user: { role: string }) {
  if (user.role !== 'MEGA_ADMIN') return jsonError('Backup portal sirf Mega Admin ke liye hai', 403)
  return null
}

export async function GET(req: Request) {
  const auth = await requireUser(req)
  if (auth.error) return auth.error
  const denied = requireMegaAdmin(auth.user)
  if (denied) return denied

  const repo = backupRepo()
  if (!isBackupConfigured()) {
    return Response.json({ configured: false, repo, schedule: BACKUP_SCHEDULE_PK, releases: [], runs: { backup: null, restore: null } })
  }

  try {
    const token = backupToken()
    const [releases, runs] = await Promise.all([listReleases(token, repo), listRuns(token, repo)])
    return Response.json({ configured: true, repo, schedule: BACKUP_SCHEDULE_PK, releases, runs })
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : 'Backup repo se baat nahi hui', 502)
  }
}

export async function POST(req: Request) {
  const auth = await requireUser(req)
  if (auth.error) return auth.error
  const denied = requireMegaAdmin(auth.user)
  if (denied) return denied

  if (!isBackupConfigured()) {
    return jsonError('GITHUB_BACKUP_TOKEN set nahi hai — pehle Vercel env me add karein', 400)
  }

  let body: { action?: string; targetUrl?: string; tag?: string }
  try {
    body = await req.json()
  } catch {
    return jsonError('Invalid JSON body')
  }

  const token = backupToken()
  const repo = backupRepo()

  try {
    if (body.action === 'run-backup') {
      await dispatchWorkflow(token, repo, WORKFLOW_BACKUP)
      return Response.json({ ok: true, message: 'Daily Backup start ho gaya — 2-3 minute me status update hoga' })
    }

    if (body.action === 'restore') {
      const targetUrl = sanitizeTargetUrl(body.targetUrl ?? '')
      if (!targetUrl) {
        return jsonError('Target DB URL valid nahi — postgresql://... wala pura connection string dalein', 400)
      }
      const tag = (body.tag ?? '').trim()
      await setRestoreTargetSecret(token, repo, targetUrl)
      await dispatchWorkflow(token, repo, WORKFLOW_RESTORE, tag ? { tag } : undefined)
      return Response.json({ ok: true, message: 'Restore start ho gaya — target DB fresh hona chahiye (warna workflow khud abort karega)' })
    }

    return jsonError('Unknown action')
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : 'GitHub action fail hua', 502)
  }
}
