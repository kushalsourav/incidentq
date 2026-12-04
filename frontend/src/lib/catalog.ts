import { api } from './api'
/** The fixed ten incidents and the four datasets they come from (backend/app/catalog.py). */
export type CatalogEntry = {
  n: number; id: string; title: string; dataset: 'petshop' | 'rcaeval' | 'loghub' | 'example'; replay: string; answer: 'known' | 'none'; sample: boolean; learning: 'practice' | 'unseen' | null; shows: string
  available: boolean; reason: string | null; data_at: string | null; last_run: { run_id: string; at: string; version: string | null; incident_id: string; outcome: string | null } | null; latest: { incident_id: string; at: string; version: string | null } | null
}
export type CatalogDataset = { id: CatalogEntry['dataset']; name: string; data: string; licence: string; source: string; incidents: number; available: number; samples: CatalogEntry[] }
export type Catalog = { datasets: CatalogDataset[]; incidents: CatalogEntry[] }
export const getCatalog = () => api<Catalog>('/api/catalog')
