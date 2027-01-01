import { useSyncExternalStore } from 'react'
import type { ProductionApi } from './api'
import { createFakeApi } from './fake'
import { seed } from './seed'

const fake = createFakeApi(localStorage, seed)
// Another tab changed something: show it here too, as a live backend would.
addEventListener('storage', () => fake.reload())

export const api: ProductionApi = fake
export const useProduction = () => useSyncExternalStore(api.subscribe, api.getState)
