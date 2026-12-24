import { ShopsMapView } from '@/components/dms/shops-map-view'

// Task 144 — sab shops ki locations ka dedicated map page (GPS pin health ke sath).
// Auth: middleware (signed cookie) + shell role guard is page ko protect karte hain.
export const metadata = { title: 'Shops Map — DistriFlow' }

export default function ShopsMapPage() {
  return <ShopsMapView />
}
