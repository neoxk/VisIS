import { useMemo, useState } from 'react'
import { useProduction } from '../data'
import type { OrderFields as Fields } from '../data/api'
import type { Channel, Customer, Delivery, Order } from '../domain/types'
import { HOW, SOURCE } from './format'

/** An order while it is being typed in: everything but its products. */
export interface OrderDraft {
  customer: string; name: string; contact: string; phone: string; email: string; reference: string; source: Channel | ''; responsible: string
  due: string; dueTime: string; fixed: boolean; delivery: Delivery; address: string; note: string
}
export const newOrderDraft = (responsible: string): OrderDraft => ({
  customer: '', name: '', contact: '', phone: '', email: '', reference: '', source: '', responsible, due: '', dueTime: '', fixed: false, delivery: 'pickup', address: '', note: '',
})
export const orderDraftOf = (o: Order): OrderDraft => ({
  customer: o.customer, name: o.name ?? '', contact: o.contact?.name ?? '', phone: o.contact?.phone ?? '', email: o.contact?.email ?? '', reference: o.reference ?? '', source: o.source ?? '',
  responsible: o.responsible ?? '', due: o.due, dueTime: o.dueTime ?? '', fixed: !!o.fixed, delivery: o.delivery ?? 'pickup', address: o.address ?? '', note: o.note ?? '',
})
/** Leaves out what is empty. */
const filled = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]).filter(([, v]) => v)) as Partial<T>
export function fieldsOf(d: OrderDraft): Fields {
  const { customer, due, contact, phone, email, source, address, ...rest } = d
  const person = filled({ name: contact, phone, email })
  return {
    ...filled(rest), customer: customer.trim(), due, delivery: d.delivery, ...(source && { source }),
    ...(Object.keys(person).length > 0 && { contact: person }), ...(d.delivery !== 'pickup' && address.trim() && { address: address.trim() }),
  }
}

export const inDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10) }
const same = (a = '', b = '') => a.trim().toLowerCase() === b.trim().toLowerCase()
export const customerNamed = (all: Customer[], name: string) => all.find((c) => name.trim() && (same(c.name, name) || same(c.short, name)))

export function CustomerFields({ value: d, optional, onChange }: { value: OrderDraft; optional?: boolean; onChange(d: OrderDraft): void }) {
  const { customers } = useProduction()
  const [more, setMore] = useState(!!(d.contact || d.reference || d.source || d.name))
  const known = customerNamed(customers, d.customer)
  const names = useMemo(() => customers.filter((c) => !c.hidden).map((c) => c.short || c.name).sort((a, b) => a.localeCompare(b)), [customers])
  const text = (k: 'name' | 'contact' | 'phone' | 'email' | 'reference' | 'responsible', label: string, more = {}) =>
    <label>{label}<input id={`order-${k}`} value={d[k]} maxLength={120} onChange={(e) => onChange({ ...d, [k]: e.target.value })} {...more} /></label>
  return (
    <section className="fields">
      <label className="half">Customer
        <input id="customer" list="customers" value={d.customer} required={!optional} pattern=".*\S.*" autoComplete="off" autoFocus={!d.customer} placeholder={optional ? 'Not needed for a counter sale' : ''} onChange={(e) => {
          const c = customerNamed(customers, e.target.value)
          const person = c?.contacts[0]
          onChange({ ...d, customer: e.target.value, ...(c && {
            contact: person?.name ?? '', phone: person?.phone ?? '', email: person?.email ?? '', delivery: c.delivery ?? d.delivery, address: c.deliveryAddresses?.[0] ?? c.address ?? '',
          }) })
        }} />
        <datalist id="customers">{names.map((c) => <option key={c} value={c} />)}</datalist>
        {d.customer.trim() && !known && <span className="hint-text">New customer, will be added</span>}
        {known?.note && <span className="hint-text">{known.note}</span>}
      </label>
      <div className="half half-pair">{text('phone', 'Phone', { type: 'tel' })}{text('email', 'Email', { type: 'email' })}</div>
      {more ? <>
        {text('contact', 'Contact person')}
        {text('name', 'Name of the order', { placeholder: 'Shirts for the summer race' })}
        {text('reference', 'Their order number')}
        <label>Came in through<select value={d.source} onChange={(e) => onChange({ ...d, source: e.target.value as Channel | '' })}><option value="" />{Object.entries(SOURCE).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
        {text('responsible', 'Who looks after it')}
      </> : <div className="wide"><button type="button" className="text" onClick={() => setMore(true)}>Contact person, name of the order, their number…</button></div>}
    </section>
  )
}

export function HandoverFields({ value: d, onChange }: { value: OrderDraft; onChange(d: OrderDraft): void }) {
  const { customers } = useProduction()
  const c = customerNamed(customers, d.customer)
  const addresses = [...new Set([...(c?.deliveryAddresses ?? []), c?.address].filter((x): x is string => !!x))]
  return <>
    <label>Due
      <input id="due" type="date" value={d.due} min={inDays(-365)} onChange={(e) => onChange({ ...d, due: e.target.value })} required />
      <span className="quick">{([['Today', 0], ['Tomorrow', 1], ['In a week', 7]] as const).map(([t, n]) => <button type="button" key={t} className="text" onClick={() => onChange({ ...d, due: inDays(n) })}>{t}</button>)}</span>
    </label>
    <label>Time, if it matters<input id="due-time" type="time" value={d.dueTime} onChange={(e) => onChange({ ...d, dueTime: e.target.value })} /></label>
    <label>How<select id="delivery" value={d.delivery} onChange={(e) => onChange({ ...d, delivery: e.target.value as Delivery })}>{Object.entries(HOW).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
    <label className="yes wide"><input type="checkbox" checked={d.fixed} onChange={(e) => onChange({ ...d, fixed: e.target.checked })} />The date can’t move, for example because of an event</label>
    {d.delivery !== 'pickup' && (
      <label className="wide">Address<input id="address" list="addresses" required pattern=".*\S.*" value={d.address} onChange={(e) => onChange({ ...d, address: e.target.value })} /><datalist id="addresses">{addresses.map((a) => <option key={a} value={a} />)}</datalist></label>
    )}
  </>
}
