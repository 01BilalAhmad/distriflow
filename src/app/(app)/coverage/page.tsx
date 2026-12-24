import { CoverageView } from '@/components/dms/coverage-view'

// Task 144 — booker-wise aaj ki coverage: kis shop visit hui, kis ki miss, kis kis ka order bana.
// Auth: middleware (signed cookie) + shell role guard is page ko protect karte hain.
export const metadata = { title: 'Aaj ki Coverage — DistriFlow' }

export default function CoveragePage() {
  return <CoverageView />
}
