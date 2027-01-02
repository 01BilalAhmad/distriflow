'use client'

/**
 * Task 179 — print header LOGO (per-distributor).
 *
 * Har distributor Settings page se apna logo upload karta hai (AppSetting KV:
 * printLogo = data URL). Print docs (Stock Report / Shop Ledger / Load Form)
 * ke header ke "AL" initials box ki jagah ab yahi logo chapta hai — na ho to
 * purana initials box waisa hi fallback hai.
 *
 * usePrintLogo(): GET /api/settings ek dafa + module-level promise cache —
 * print docs baar baar mount/unmount hote hain, har mount par API na chale.
 * Settings save/remove par bustPrintLogoCache() cache refresh karta hai.
 * Fail (staff role / network) par '' milta hai => print KABHI logo ke liye
 * block nahi hota, bas initials fallback dikhta hai.
 */

import { useEffect, useState } from 'react'
import type { CSSProperties } from 'react'
import { api } from '@/lib/dms-api'

let logoPromise: Promise<string> | null = null

function fetchLogo(): Promise<string> {
  if (!logoPromise) {
    logoPromise = api<{ profile?: { logo?: string } }>('/api/settings')
      .then((res) => {
        const v = res?.profile?.logo ?? ''
        return v.startsWith('data:image/') ? v : ''
      })
      .catch(() => '') // network/permission fail => initials fallback (silent)
  }
  return logoPromise
}

/** Settings page logo save/remove ke baad call karo — agli print preview fresh logo laayegi */
export function bustPrintLogoCache() {
  logoPromise = null
}

/** Print doc ke andar: uploaded logo (data URL) ya '' (initials fallback) */
export function usePrintLogo(): string {
  const [logo, setLogo] = useState('')
  useEffect(() => {
    let alive = true
    fetchLogo().then((l) => {
      if (alive && l) setLogo(l)
    })
    return () => {
      alive = false
    }
  }, [])
  return logo
}

/** Header logo box — logo ho to <img> (object-contain, white bg par clean), warna initials text */
export function PrintLogo({ logo, initials, boxClass, boxStyle }: {
  logo: string
  initials: string
  boxClass: string
  boxStyle?: CSSProperties
}) {
  return (
    <div className={boxClass} style={boxStyle}>
      {logo ? (
        <img
          src={logo}
          alt=""
          style={{ width: '100%', height: '100%', objectFit: 'contain', backgroundColor: '#ffffff' }}
        />
      ) : (
        initials
      )}
    </div>
  )
}
