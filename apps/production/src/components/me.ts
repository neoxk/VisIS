import { useSyncExternalStore } from 'react'

// There are no logins: whoever uses this computer can leave their name, and it goes with what they record.
const KEY = 'visis-name'
const listeners = new Set<() => void>()
const read = () => { try { return localStorage.getItem(KEY) ?? '' } catch { return '' } }
export const myName = () => read().trim()
export function setMyName(name: string) {
  try { localStorage.setItem(KEY, name) } catch { /* then it isn't remembered */ }
  listeners.forEach((l) => l())
}
export const useMyName = () => useSyncExternalStore((l) => { listeners.add(l); return () => void listeners.delete(l) }, read)
