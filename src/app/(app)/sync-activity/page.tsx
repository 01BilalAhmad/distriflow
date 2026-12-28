import { SyncActivityView } from '@/components/dms/sync-activity-view'

// Task 162 — booker sync activity: kon booker kis time market me hy (Sync Up/Down times).
// Auth: middleware (signed cookie) + shell role guard is page ko protect karte hain.
export const metadata = { title: 'Booker Sync Activity — DistriFlow' }

export default function SyncActivityPage() {
  return <SyncActivityView />
}
