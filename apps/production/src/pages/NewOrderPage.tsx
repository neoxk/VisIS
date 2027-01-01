import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { useRun } from '../components/feedback'
import { day } from '../components/format'
import { LineEditor, ProductPicker, draftOf, isComplete, lineOfDraft, newDraft, type Draft } from '../components/LineEditor'
import { myName } from '../components/me'
import { CustomerFields, HandoverFields, customerNamed, fieldsOf, inDays, newOrderDraft, orderDraftOf } from '../components/OrderFields'
import { api, useProduction } from '../data'
import { contents, linesOf } from '../domain/rules'

function useDrafts(start: () => Draft[]) {
  const [drafts, setDrafts] = useState(start)
  const [open, setOpen] = useState<number | null>(null)
  const add = (d: Draft) => { setDrafts((all) => [...all, d]); setOpen(d.key) }
  const list = drafts.map((d) => (
    <LineEditor key={d.key} draft={d} open={open === d.key} onOpen={() => setOpen(d.key)} onChange={(n) => setDrafts(drafts.map((x) => (x.key === d.key ? n : x)))}
      onRemove={() => setDrafts(drafts.filter((x) => x.key !== d.key))} />
  ))
  /** Opens the first product that isn't complete, so it is never hidden in a closed row. */
  const incomplete = () => {
    const bad = drafts.find((d) => !isComplete(d))
    if (bad) setOpen(bad.key)
    return !!bad
  }
  return { drafts, setDrafts, add, list, incomplete }
}

export function NewOrderPage() {
  const state = useProduction()
  const run = useRun()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const again = state.orders.find((o) => o.id === params.get('again'))
  const [order, setOrder] = useState(() => (again ? { ...orderDraftOf(again), reference: '', due: '', dueTime: '', fixed: false, note: '' } : newOrderDraft(myName())))
  const [handedOver, setHandedOver] = useState(false)
  const { drafts, setDrafts, add, list, incomplete } = useDrafts(() => (again ? linesOf(state, again.id).filter((l) => !l.cancelled).map((l) => ({ ...draftOf(state.products, l), due: '' })) : []))
  const [missing, setMissing] = useState('')

  const known = customerNamed(state.customers, order.customer)
  const earlier = state.orders.filter((o) => known && o.customerId === known.id).slice(-3).reverse()

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!drafts.length) return setMissing('Add at least one product.')
    if (incomplete()) return setMissing('This product still needs a quantity and at least one step.')
    setMissing('')
    const fields = fieldsOf(order)
    const made = await run(() => api.createOrder({
      ...fields, customer: fields.customer || (handedOver ? 'Counter sale' : ''), due: handedOver ? inDays(0) : fields.due, handedOver, lines: drafts.map(lineOfDraft),
    }), (o) => ({ text: `Order ${o.number} saved` }))
    if (made) navigate(`/orders/${made.id}`)
  }

  return (
    <main className="sheet">
      <h1>New order</h1>
      <form className="new-order" onSubmit={submit}>
        <CustomerFields value={order} optional={handedOver} onChange={setOrder} />
        {!again && earlier.length > 0 && (
          <section className="earlier">
            <span className="hint-text">Ordered before</span>
            {earlier.map((o) => (
              <button type="button" key={o.id} className="text" onClick={() => setDrafts([...drafts, ...linesOf(state, o.id).map((l) => ({ ...draftOf(state.products, l), due: '' }))])}>
                Add the same as {day(o.received)}: {contents(state, Object.fromEntries(linesOf(state, o.id).map((l) => [l.id, l.qty])))}
              </button>
            ))}
          </section>
        )}
        <section>
          <h3>Products</h3>
          <div className="lines">{list}</div>
          <ProductPicker onPick={(p) => { setMissing(''); add(newDraft(p)) }} />
          {missing && <p className="late" role="alert">{missing}</p>}
        </section>
        <section className="fields">
          <h3 className="wide">Handing over</h3>
          <label className="yes wide"><input type="checkbox" checked={handedOver} onChange={(e) => setHandedOver(e.target.checked)} />Sold over the counter, everything is done</label>
          {!handedOver && <HandoverFields value={order} onChange={setOrder} />}
          <label className="wide">Note<input value={order.note} onChange={(e) => setOrder({ ...order, note: e.target.value })} /></label>
        </section>
        <div className="row"><button className="primary">Save order</button></div>
      </form>
    </main>
  )
}

/** Something more for an order that exists. */
export function AddProductPage() {
  const { orderId = '' } = useParams()
  const state = useProduction()
  const run = useRun()
  const navigate = useNavigate()
  const { drafts, add, list, incomplete } = useDrafts(() => [])
  const order = state.orders.find((o) => o.id === orderId)
  if (!order) return <main className="sheet"><h1>There is no order {orderId}</h1></main>
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!drafts.length || incomplete()) return
    for (const d of drafts) if (!(await run(() => api.addLine(orderId, lineOfDraft(d)), (l) => ({ text: `${l.title} added` })))) return
    navigate(`/orders/${orderId}`)
  }
  return (
    <main className="sheet">
      <h1>Add to order {order.number}</h1>
      <p className="of">{order.customer}</p>
      <form className="new-order" onSubmit={submit}>
        <section><div className="lines">{list}</div><ProductPicker autoFocus onPick={(p) => add(newDraft(p))} /></section>
        <div className="row"><button className="primary" disabled={!drafts.length}>Add to the order</button></div>
      </form>
    </main>
  )
}

export function EditOrderPage() {
  const { orderId = '' } = useParams()
  const state = useProduction()
  const run = useRun()
  const navigate = useNavigate()
  const order = state.orders.find((o) => o.id === orderId)
  const [draft, setDraft] = useState(() => order && orderDraftOf(order))
  if (!order || !draft) return <main className="sheet"><h1>There is no order {orderId}</h1></main>
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (await run(() => api.editOrder(orderId, fieldsOf(draft!)), (o) => ({ text: `Order ${o.number} saved` }))) navigate(`/orders/${orderId}`)
  }
  return (
    <main className="sheet">
      <h1>Order {order.number}</h1>
      <form className="new-order" onSubmit={submit}>
        <CustomerFields value={draft} onChange={setDraft} />
        <section className="fields">
          <h3 className="wide">Handing over</h3>
          <HandoverFields value={draft} onChange={setDraft} />
          <label className="wide">Note<input value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} /></label>
        </section>
        <div className="row"><button className="primary">Save</button><Link className="button" to={`/orders/${orderId}`}>Cancel</Link></div>
      </form>
    </main>
  )
}

export function EditLinePage() {
  const { orderId = '', lineId = '' } = useParams()
  const state = useProduction()
  const run = useRun()
  const navigate = useNavigate()
  const line = state.lines.find((l) => l.id === lineId)
  const [draft, setDraft] = useState(() => line && draftOf(state.products, line))
  if (!line || !draft) return <main className="sheet"><h1>This product no longer exists</h1></main>
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (await run(() => api.editLine(lineId, lineOfDraft(draft!)), (l) => ({ text: `${l.title} saved` }))) navigate(`/orders/${orderId}`)
  }
  return (
    <main className="sheet">
      <h1>{line.title}</h1>
      <form className="new-order" onSubmit={submit}>
        <LineEditor draft={draft} open onChange={setDraft} />
        <div className="row"><button className="primary">Save</button><Link className="button" to={`/orders/${orderId}`}>Cancel</Link></div>
      </form>
    </main>
  )
}
