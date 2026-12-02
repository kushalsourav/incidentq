import { api } from './api'
/** One entry of the dataset catalog the server builds from what is actually imported. */
export type DatasetScenario = { id: string; name: string; incidents: number; unseen: number }
export type DatasetCard = {
  id: 'petshop' | 'controlled' | 'loghub' | 'outage' | 'upload' | string
  name: string; summary: string; source: string; licence: string | null; data_type: string
  incidents: number; unseen: number | null; scenarios: DatasetScenario[]
  replayable: boolean; reason: string | null; browse: 'real' | 'training' | null
}
export type ReplayCandidate = { id: string; title: string; events: number; scenario: string | null; replayed: boolean }
export const getCatalog = () => api<{ catalog: DatasetCard[] }>('/api/datasets').then(r => r.catalog)
export const getCandidates = (dataset: string, scenario?: string) =>
  api<{ items: ReplayCandidate[] }>(`/api/live/candidates?dataset=${encodeURIComponent(dataset)}${scenario ? `&scenario=${encodeURIComponent(scenario)}` : ''}`).then(r => r.items)
const DATA_TYPE_ICON: Record<string, string> = { metrics: 'monitoring', logs: 'article', 'status updates': 'campaign', 'logs or metrics': 'upload_file' }
export const dataTypeIcon = (t: string) => DATA_TYPE_ICON[t] ?? 'database'
export const DATASET_ICON: Record<string, string> = { petshop: 'storefront', controlled: 'school', loghub: 'dns', outage: 'campaign', upload: 'upload_file' }
/** "34 incidents · 12 unseen". The unseen part is left out for datasets that have no unseen split. */
export const incidentLine = (d: Pick<DatasetCard, 'incidents' | 'unseen'>): string =>
  `${d.incidents} ${d.incidents === 1 ? 'incident' : 'incidents'}${d.unseen != null ? ` · ${d.unseen} unseen` : ''}`
export const SPEEDS = [1, 2, 4] as const
