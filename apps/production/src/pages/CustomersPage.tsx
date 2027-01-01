import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useRun } from '../components/feedback'
import { HOW, day, money, numberOf } from '../components/format'
import { api, useProduction } from '../data'
import { orderTotal } from '../domain/rules'
import type { Contact, Customer, Delivery } from '../domain/types'

const EMPTY: Customer = { id: '', kind: 'company', name: '', contacts: [] }

export function CustomersPage() {
  const { customers } = useProduction()
  const [params, setParams] = useSearchParams()
  const [query, setQuery] = useState('')
  const id = params.get('id')
  const shown = customers.filter((c) => `${c.name} ${c.short ?? ''} ${c.contacts.map((p) => p.name).join(' ')}`.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => Number(!!a.hidden) - Number(!!b.hidden) || a.name.localeCompare(b.name, 'sl'))
  const customer = id === 'new' ? EMPTY : (customers.find((c) => c.id === id) ?? shown[0])
  return (
    <main className="split">
      <nav aria-label="Customers">
        <div className="bar"><h1>Customers</h1><button onClick={() => setParams({ id: 'new' })}>New</button></div>
        <input id="find-customer" type="search" placeholder="Find a customer" aria-label="Find a customer" value={query} onChange={(e) => setQuery(e.target.value)} />
        <div style={{ margin: '12px 0' }}>
          {shown.map((c) => <button key={c.id} className="item" aria-current={c === customer || undefined} onClick={() => setParams({ id: c.id })}>{c.short || c.name}{c.hidden && <small>Not active</small>}</button>)}
          {!shown.length && <p className="empty">{customers.length ? 'Nobody by that name.' : 'No customers yet. They are added with their first order.'}</p>}
        </div>
      </nav>
      {customer && <CustomerForm key={customer.id} customer={customer} onSaved={(c) => setParams({ id: c.id })} />}
    </main>
  )
}

function CustomerForm({ customer, onSaved }: { customer: Customer; onSaved(c: Customer): void }) {
  const state = useProduction()
  const run = useRun()
  const [c, setC] = useState(customer)
  const [term, setTerm] = useState(String(customer.term ?? ''))
  const [addresses, setAddresses] = useState((customer.deliveryAddresses ?? []).join('\n'))
  const orders = state.orders.filter((o) => o.customerId === customer.id).sort((a, b) => b.received.localeCompare(a.received))
  const text = (k: 'name' | 'short' | 'tax' | 'address' | 'invoiceEmail' | 'note', label: string, className = '', more = {}) =>
    <label className={className}>{label}<input id={`customer-${k}`} value={c[k] ?? ''} maxLength={200} onChange={(e) => setC({ ...c, [k]: e.target.value })} {...more} /></label>
  const setContact = (i: number, v: Contact) => setC({ ...c, contacts: c.contacts.map((x, j) => (j === i ? v : x)) })
  async function submit(e: FormEvent) {
    e.preventDefault()
    const saved = await run(() => api.saveCustomer({
      ...c, name: c.name.trim(), term: numberOf(term), deliveryAddresses: addresses.split('\n').map((x) => x.trim()).filter(Boolean),
      contacts: c.contacts.filter((x) => x.name || x.phone || x.email),
    }), (x) => ({ text: `${x.name} saved` }))
    if (saved) onSaved(saved)
  }
  return (
    <div className="sheet">
      <h1>{customer.name || 'New customer'}</h1>
      <form className="new-order" onSubmit={submit}>
        <section className="fields">
          {text('name', 'Full name', 'half', { required: true, pattern: '.*\\S.*', autoFocus: !customer.id })}
          {text('short', 'What you call them', 'half')}
          <label>Kind<select value={c.kind} onChange={(e) => setC({ ...c, kind: e.target.value as Customer['kind'] })}><option value="company">Company or club</option><option value="person">Private person</option></select></label>
          {c.kind === 'company' && <>{text('tax', 'Tax number')}<label className="yes"><input type="checkbox" checked={!!c.vatPayer} onChange={(e) => setC({ ...c, vatPayer: e.target.checked })} />Pays VAT</label></>}
          {text('address', 'Billing address', 'wide', { placeholder: 'Street 1, 1000 Ljubljana' })}
          <label className="half">Delivery addresses, one per line<textarea rows={3} value={addresses} onChange={(e) => setAddresses(e.target.value)} /></label>
          <label className="half">Usual delivery<select value={c.delivery ?? ''} onChange={(e) => setC({ ...c, delivery: (e.target.value || undefined) as Delivery | undefined })}><option value="" />{Object.entries(HOW).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
          {text('invoiceEmail', 'Email for invoices', 'half', { type: 'email' })}
          <label className="half">Payment term, days<input inputMode="numeric" pattern="\d*" value={term} onChange={(e) => setTerm(e.target.value)} /></label>
          {text('note', 'Note, shown when you take an order', 'wide')}
        </section>
        <section>
          <h3>Contacts</h3>
          {c.contacts.map((p, i) => (
            <div key={i} className="group-row" style={{ marginBottom: 12 }}>
              {(['name', 'phone', 'email'] as const).map((k) => <label key={k}>{{ name: 'Name', phone: 'Phone', email: 'Email' }[k]}<input type={k === 'email' ? 'email' : 'text'} value={p[k] ?? ''} onChange={(e) => setContact(i, { ...p, [k]: e.target.value })} /></label>)}
              <button type="button" className="icon" aria-label="Remove contact" onClick={() => setC({ ...c, contacts: c.contacts.filter((_, j) => j !== i) })}>×</button>
            </div>
          ))}
          <button type="button" onClick={() => setC({ ...c, contacts: [...c.contacts, {}] })}>Add a contact</button>
        </section>
        {customer.id && <label className="yes"><input type="checkbox" checked={!!c.hidden} onChange={(e) => setC({ ...c, hidden: e.target.checked })} />Not active any more: don’t suggest it for new orders</label>}
        <div className="row"><button className="primary">Save</button></div>
      </form>
      {orders.length > 0 && (
        <section style={{ marginTop: 38 }}>
          <h3>Orders</h3>
          <table className="grid"><tbody>
            {orders.map((o) => { const t = orderTotal(state, o.id); return <tr key={o.id}><td><Link to={`/orders/${o.id}`}>{o.number}</Link></td><td>{o.name}</td><td>{day(o.received)}</td><td className="number">{t.net ? money(t.net) : ''}</td></tr> })}
          </tbody></table>
        </section>
      )}
    </div>
  )
}
