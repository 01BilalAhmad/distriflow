import { describe, it, expect } from 'vitest'
import { box } from 'tweetnacl'
import {
  parseReleases,
  parseRuns,
  runActive,
  sanitizeTargetUrl,
  backupRepo,
  isBackupConfigured,
  sealSecret as sealSecretForTest,
} from './backup-portal'
import sealedbox from 'tweetnacl-sealedbox-js'

/**
 * Task 142 — Backup Portal helpers ke unit tests.
 * Portal ka sara critical math/validation yahan pin hai: URL validation
 * (restore target), release/run parsing, aur sealed-box crypto roundtrip
 * (GitHub secret put ka tarika) taake secret-set logic live API ke bina bhi proven rahe.
 */

// ---------- sanitizeTargetUrl ----------

describe('sanitizeTargetUrl', () => {
  it('valid postgres URL par sslmode=require add karta hai', () => {
    const out = sanitizeTargetUrl('postgresql://user:pass@ep-x.neon.tech/neondb')
    expect(out).toBe('postgresql://user:pass@ep-x.neon.tech/neondb?sslmode=require')
  })

  it('postgres:// prefix bhi chalta hai', () => {
    expect(sanitizeTargetUrl('postgres://u:p@h/db')).toBe('postgres://u:p@h/db?sslmode=require')
  })

  it('already sslmode ho to double append nahi karta', () => {
    const url = 'postgresql://u:p@h/db?sslmode=require'
    expect(sanitizeTargetUrl(url)).toBe(url)
  })

  it('pooled host ko direct endpoint me badalta hai (bulk restore reliable)', () => {
    const out = sanitizeTargetUrl('postgresql://u:p@ep-x-pooler.c-13.us-east-1.aws.neon.tech/neondb')
    expect(out).toBe('postgresql://u:p@ep-x.c-13.us-east-1.aws.neon.tech/neondb?sslmode=require')
  })

  it('query params ke sath bhi sslmode append hota hai (&)', () => {
    const out = sanitizeTargetUrl('postgresql://u:p@h/db?connect_timeout=10')
    expect(out).toBe('postgresql://u:p@h/db?connect_timeout=10&sslmode=require')
  })

  it('invalid URLs reject hote hain', () => {
    expect(sanitizeTargetUrl('')).toBeNull()
    expect(sanitizeTargetUrl('   ')).toBeNull()
    expect(sanitizeTargetUrl('mysql://u:p@h/db')).toBeNull()
    expect(sanitizeTargetUrl('javascript:alert(1)')).toBeNull()
    expect(sanitizeTargetUrl('postgresql://h/db')).toBeNull() // no @ (no creds/host split)
    expect(sanitizeTargetUrl('postgresql://u p@h/db')).toBeNull() // whitespace
    expect(sanitizeTargetUrl("postgresql://u:p@h/db'--")).toBeNull() // quote injection
    expect(sanitizeTargetUrl('postgresql://' + 'a'.repeat(600) + '@h/db')).toBeNull() // too long
  })
})

// ---------- parseReleases ----------

describe('parseReleases', () => {
  it('size = sab assets ka sum, newest pehle', () => {
    const rows = parseReleases([
      {
        tag_name: 'backup-2026-12-21',
        created_at: '2026-12-21T21:10:00Z',
        html_url: 'https://github.com/x/releases/backup-2026-12-21',
        assets: [
          { name: 'a.sql.gz.enc', size: 100 },
          { name: 'a.sha256', size: 10 },
        ],
      },
      {
        tag_name: 'backup-2026-12-22',
        created_at: '2026-12-22T21:10:00Z',
        html_url: 'https://github.com/x/releases/backup-2026-12-22',
        assets: [{ name: 'b.sql.gz.enc', size: 133104 }],
      },
    ])
    expect(rows).toHaveLength(2)
    expect(rows[0].tag).toBe('backup-2026-12-22')
    expect(rows[0].sizeBytes).toBe(133104)
    expect(rows[1].sizeBytes).toBe(110)
    expect(rows[0].url).toContain('releases')
  })

  it('assets missing ho to crash nahi', () => {
    const rows = parseReleases([{ tag_name: 't', created_at: '2026-01-01T00:00:00Z', html_url: '', assets: [] }])
    expect(rows[0].sizeBytes).toBe(0)
  })
})

// ---------- parseRuns / runActive ----------

describe('parseRuns', () => {
  const mkRun = (over: Record<string, unknown>) => ({
    id: 1,
    name: 'Daily Backup',
    status: 'completed',
    conclusion: 'success',
    created_at: '2026-12-22T16:17:20Z',
    html_url: 'https://github.com/x/actions/runs/1',
    event: 'schedule',
    ...over,
  })

  it('Daily Backup + Restore to Target DB ka latest run uthata hai (doosre workflows ignore)', () => {
    const view = parseRuns({
      workflow_runs: [
        mkRun({ id: 1, name: 'Daily Backup', created_at: '2026-12-22T16:17:20Z', conclusion: 'success' }),
        mkRun({ id: 2, name: 'Daily Backup', created_at: '2026-12-22T09:00:00Z', conclusion: 'failure' }),
        mkRun({ id: 3, name: 'Restore to Target DB', created_at: '2026-12-22T18:00:00Z', status: 'in_progress', conclusion: null }),
        mkRun({ id: 4, name: 'Restore Test (on-demand)', created_at: '2026-12-22T18:00:00Z' }), // ignore
      ],
    })
    expect(view.backup?.id).toBe(1)
    expect(view.backup?.conclusion).toBe('success')
    expect(view.restore?.id).toBe(3)
    expect(view.restore?.status).toBe('in_progress')
  })

  it('runs missing ho to null', () => {
    expect(parseRuns({}).backup).toBeNull()
    expect(parseRuns({}).restore).toBeNull()
  })

  it('runActive: queued/in_progress true, completed/null false', () => {
    expect(runActive({ id: 1, workflow: 'w', status: 'queued', conclusion: null, createdAt: '', url: '' })).toBe(true)
    expect(runActive({ id: 1, workflow: 'w', status: 'in_progress', conclusion: null, createdAt: '', url: '' })).toBe(true)
    expect(runActive({ id: 1, workflow: 'w', status: 'completed', conclusion: 'success', createdAt: '', url: '' })).toBe(false)
    expect(runActive(null)).toBe(false)
  })
})

// ---------- sealed box (GitHub secret put ka crypto roundtrip) ----------

describe('sealSecretForTest (libsodium sealed box)', () => {
  it('seal kar ke apni keys se wapas khul jata hai', () => {
    const kp = box.keyPair()
    const secret = 'postgresql://neondb_owner:pw@ep-x.neon.tech/neondb?sslmode=require'
    const sealed = sealSecretForTest(secret, Buffer.from(kp.publicKey).toString('base64'))
    const opened = sealedbox.open(Buffer.from(sealed, 'base64'), kp.publicKey, kp.secretKey)
    expect(Buffer.from(opened ?? []).toString('utf8')).toBe(secret)
  })

  it('ghalat key se decrypt nahi hota (null return)', () => {
    const kp = box.keyPair()
    const wrong = box.keyPair()
    const sealed = sealSecretForTest('top-secret', Buffer.from(kp.publicKey).toString('base64'))
    expect(sealedbox.open(Buffer.from(sealed, 'base64'), wrong.publicKey, wrong.secretKey)).toBeNull()
  })
})

// ---------- config ----------

describe('backupRepo / isBackupConfigured', () => {
  it('default repo fallback', () => {
    delete process.env.GITHUB_BACKUP_REPO
    expect(backupRepo()).toBe('01BilalAhmad/distriflow-backups')
  })

  it('token missing par configured=false', () => {
    const prev = process.env.GITHUB_BACKUP_TOKEN
    delete process.env.GITHUB_BACKUP_TOKEN
    expect(isBackupConfigured()).toBe(false)
    process.env.GITHUB_BACKUP_TOKEN = 'tok'
    expect(isBackupConfigured()).toBe(true)
    if (prev === undefined) delete process.env.GITHUB_BACKUP_TOKEN
    else process.env.GITHUB_BACKUP_TOKEN = prev
  })
})
