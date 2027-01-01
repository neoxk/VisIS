const date = (d: string) => new Date(d.length > 10 ? d : d + 'T12:00')
export const day = (d: string) => date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
export const dayTime = (d: string) =>
  date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** "Wed 30 Dec, in 2 days" */
export function dueText(d: string, today = new Date()): { text: string; days: number } {
  const noon = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12)
  const days = Math.round((date(d).getTime() - noon.getTime()) / 86_400_000)
  const when = days === 0 ? 'today' : days === 1 ? 'tomorrow' : days > 0 ? `in ${days} days` : days === -1 ? '1 day late' : `${-days} days late`
  return { days, text: `${date(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}, ${when}` }
}
export const money = (n: number) => n.toLocaleString('sl-SI', { style: 'currency', currency: 'EUR' })
export const contactText = (c?: { name?: string; phone?: string; email?: string }) => [c?.name, c?.phone, c?.email].filter(Boolean).join(', ')
export const HOW = { pickup: 'They pick it up', post: 'By post', us: 'We bring or fit it' }
export const SOURCE = { counter: 'At the counter', email: 'Email', phone: 'Phone', web: 'Web' }
/** "12,5" or "12.5"; undefined when empty or not a number. */
export const numberOf = (t: string) => { const n = Number(t.trim().replace(',', '.')); return t.trim() && Number.isFinite(n) ? n : undefined }
