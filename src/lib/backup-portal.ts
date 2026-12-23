/**
 * Task 142 — Backup Portal helpers (GitHub offsite backup integration).
 *
 * DistriFlow ke "Backup & Safety" page se GitHub par banaye gaye automated
 * encrypted backup system (private repo 01BilalAhmad/distriflow-backups) ko
 * control karna: releases list, workflow dispatch, run status, aur restore
 * target secret set karna.
 *
 * Yahan SIRF pure helpers + GitHub API calls hain — auth route ke andar hoti hai
 * (MEGA_ADMIN only). Token server-side env var (GITHUB_BACKUP_TOKEN) me rehta hai,
 * client ko kabhi nahi jata.
 *
 * Env:
 * - GITHUB_BACKUP_TOKEN  GitHub classic PAT (repo scope on backup repo) — REQUIRED
 * - GITHUB_BACKUP_REPO   owner/name (default: 01BilalAhmad/distriflow-backups)
 */

import sealedbox from 'tweetnacl-sealedbox-js'

export const DEFAULT_BACKUP_REPO = '01BilalAhmad/distriflow-backups'
export const BACKUP_SCHEDULE_PK = 'Rozana 02:00 PKT (cron 21:00 UTC)'
export const WORKFLOW_BACKUP = 'backup.yml'
export const WORKFLOW_RESTORE = 'restore.yml'
export const RESTORE_SECRET_NAME = 'RESTORE_TARGET_URL'

// ---------- config ----------

export function backupRepo(): string {
  return (process.env.GITHUB_BACKUP_REPO || DEFAULT_BACKUP_REPO).trim()
}

export function backupToken(): string {
  return (process.env.GITHUB_BACKUP_TOKEN || '').trim()
}

export function isBackupConfigured(): boolean {
  return backupToken().length > 0
}

// ---------- GitHub API ----------

interface GhAsset {
  name: string
  size: number
}

interface GhRelease {
  tag_name: string
  created_at: string
  html_url: string
  assets: GhAsset[]
}

interface GhRun {
  id: number
  name: string
  status: string
  conclusion: string | null
  created_at: string
  html_url: string
}

export interface ReleaseRow {
  tag: string
  createdAt: string
  sizeBytes: number
  url: string
}

export interface RunRow {
  id: number
  workflow: string
  status: string
  conclusion: string | null
  createdAt: string
  url: string
}

export interface RunsView {
  backup: RunRow | null
  restore: RunRow | null
}

async function ghApi(token: string, repo: string, path: string, init?: RequestInit): Promise<Response> {
  return fetch(`https://api.github.com/repos/${repo}${path}`, {
    ...init,
    headers: {
      Authorization: `token ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'distriflow-backup-portal',
      ...(init?.headers ?? {}),
    },
    // GitHub API par Next ka default cache kabhi mat lagao — status polling live hona chahiye
    cache: 'no-store',
  })
}

function ghErrPrefix(status: number): string {
  if (status === 401) return 'GitHub token invalid/expired (GITHUB_BACKUP_TOKEN)'
  if (status === 403) return 'GitHub token ko permission nahi hai (repo scope chahiye) ya rate limit hit hui'
  if (status === 404) return 'Backup repo nahi mila (GITHUB_BACKUP_REPO galat ya token ko access nahi)'
  return `GitHub API error (HTTP ${status})`
}

async function ghJson<T>(token: string, repo: string, path: string): Promise<T> {
  const res = await ghApi(token, repo, path)
  if (!res.ok) throw new Error(ghErrPrefix(res.status))
  return (await res.json()) as T
}

/** Releases ko portal rows me badlo (size = sab assets ka sum, newest pehle) */
export function parseReleases(payload: GhRelease[]): ReleaseRow[] {
  return payload
    .map((r) => ({
      tag: r.tag_name,
      createdAt: r.created_at,
      sizeBytes: (r.assets ?? []).reduce((sum, a) => sum + (a.size ?? 0), 0),
      url: r.html_url,
    }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export function parseRuns(payload: { workflow_runs?: GhRun[] }): RunsView {
  const rows = (payload.workflow_runs ?? []).map((r) => ({
    id: r.id,
    workflow: r.name,
    status: r.status,
    conclusion: r.conclusion,
    createdAt: r.created_at,
    url: r.html_url,
  }))
  const pick = (name: string): RunRow | null => {
    const matching = rows.filter((r) => r.workflow === name).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    return matching[0] ?? null
  }
  return {
    backup: pick('Daily Backup'),
    restore: pick('Restore to Target DB'),
  }
}

export function runActive(run: RunRow | null): boolean {
  return run?.status === 'queued' || run?.status === 'in_progress'
}

export async function listReleases(token: string, repo: string): Promise<ReleaseRow[]> {
  const payload = await ghJson<GhRelease[]>(token, repo, '/releases?per_page=30')
  return parseReleases(payload)
}

export async function listRuns(token: string, repo: string): Promise<RunsView> {
  const payload = await ghJson<{ workflow_runs?: GhRun[] }>(token, repo, '/actions/runs?per_page=20')
  return parseRuns(payload)
}

export async function dispatchWorkflow(
  token: string,
  repo: string,
  workflowFile: string,
  inputs?: Record<string, string>,
): Promise<void> {
  const res = await ghApi(token, repo, `/actions/workflows/${workflowFile}/dispatches`, {
    method: 'POST',
    body: JSON.stringify({ ref: 'main', ...(inputs ? { inputs } : {}) }),
  })
  // GitHub 204 No Content deta hai on success
  if (!res.ok) throw new Error(ghErrPrefix(res.status))
}

// ---------- restore target secret (libsodium sealed box, GitHub ka standard tarika) ----------

/**
 * GitHub repo secret value ko repo ke public key ke sath sealed box encrypt karo.
 * (Crypto roundtrip test is function par pinned hai — same sealed-box format jo
 * GitHub Actions secrets API expect karta hai.)
 */
export function sealSecret(secret: string, publicKeyB64: string): string {
  const sealed = sealedbox.seal(new TextEncoder().encode(secret), Buffer.from(publicKeyB64, 'base64'))
  return Buffer.from(sealed).toString('base64')
}

/** Restore target connection string ko ghulail me band kar ke repo secret set karo */
export async function setRestoreTargetSecret(token: string, repo: string, targetUrl: string): Promise<void> {
  const pk = await ghJson<{ key_id: string; key: string }>(token, repo, '/actions/secrets/public-key')
  const body = JSON.stringify({ encrypted_value: sealSecret(targetUrl, pk.key), key_id: pk.key_id })
  const res = await ghApi(token, repo, `/actions/secrets/${RESTORE_SECRET_NAME}`, { method: 'PUT', body })
  if (!res.ok) throw new Error(ghErrPrefix(res.status))
}

// ---------- restore target URL validation ----------

/**
 * Target DB URL ki safaai + validation. Returns null agar URL valid nahi.
 * - postgres:// ya postgresql:// prefix lazmi
 * - Neon pooled (-pooler.) host direct endpoint me badla jata hai (bulk restore reliable)
 * - sslmode=require enforce (Neon ke liye lazmi)
 */
export function sanitizeTargetUrl(raw: string): string | null {
  const url = (raw ?? '').trim()
  if (!url) return null
  if (url.length > 500) return null
  if (!/^postgres(ql)?:\/\//i.test(url)) return null
  if (!url.includes('@')) return null
  if (/[\s'"`]/.test(url)) return null
  let out = url.replace(/-pooler\./g, '.')
  if (/[?&]sslmode=/i.test(out)) {
    // pehle se sslmode diya hua hai — chalne do
  } else if (out.includes('?')) {
    out += '&sslmode=require'
  } else {
    out += '?sslmode=require'
  }
  return out
}
