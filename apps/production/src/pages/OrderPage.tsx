import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router'
import { HOW, SOURCE, contactText, dayTime, dueText, money } from '../components/format'
import { useRun } from '../components/feedback'
import { blobsOf, type Point } from '../components/graph'
import { OrderGraph } from '../components/OrderGraph'
import { Cancel, LinePanel, StepPanel, TaskPanel } from '../components/panels'
import { myName } from '../components/me'
import { AddForm, type Spot } from '../components/StepForm'
import { api, useProduction } from '../data'
import { DRAFT, addStep, type NewStep } from '../domain/actions'
import { TITLE, activeLines, contents, count, isFinished, orderTotal, products, stagesOf, stepText, stepsOf, taskText, tasks as allTasks, titleFor, type Task } from '../domain/rules'
import type { Order, State, Status } from '../domain/types'

export function OrderPage() {
  const { orderId = '' } = useParams()
  const state = useProduction()
  const order = state.orders.find((o) => o.id === orderId)
  if (!order) return <main className="sheet"><h1>There is no order {orderId}</h1></main>
  return <OrderView key={orderId} state={state} order={order} />
}

function OrderView({ state, order }: { state: State; order: Order }) {
  const run = useRun()
  const orderId = order.id
  const [picked, setPicked] = useState<string | null>(null)
  const [adding, setAdding] = useState<{ spot: Spot; at?: Point } | null>(null)
  const [draft, setDraft] = useState<NewStep | null>(null)
  const tasks = useMemo(() => allTasks(state), [state])

  // While a step is being filled in, the graph shows what the order will look like with it.
  const { blobs, edges } = useMemo(() => {
    if (draft) {
      try {
        const preview = structuredClone(state)
        addStep(preview, draft, new Date().toISOString().slice(0, 16), (hint) => hint)
        return blobsOf(preview, orderId, allTasks(preview))
      } catch { /* not filled in far enough yet */ }
    }
    return blobsOf(state, orderId, tasks)
  }, [state, orderId, tasks, draft])

  const select = (id: string | null) => {
    if (id === DRAFT) return
    setAdding(null)
    setDraft(null)
    setPicked(id)
  }
  const add = (spot: Spot, at?: Point) => { select(null); setAdding({ spot, at }) }
  const connect = async (from: string, to: string) => {
    const step = await run(() => api.connect(from, to), (s) => ({ text: `Connected to ${s.title}` }))
    if (step) select(step.id)
  }
  useEffect(() => {
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') select(null) }
    addEventListener('keydown', close)
    return () => removeEventListener('keydown', close)
  }, [])

  const blob = blobs.find((b) => b.id === picked)
  const common = { state, orderId, onSelect: select, onAdd: add }
  const due = dueText(order.due)
  const finished = isFinished(state, orderId, tasks)
  return (
    <main className="order-page">
      <header className="order-context">
        <Link to="/">Orders</Link>
        <div><h1>{order.customer}{order.name && `, ${order.name}`}</h1><p className="of">Order {order.number}{order.reference && ` · ${order.reference}`}</p></div>
        <span className={order.cancelled ? 'late' : finished ? 'quiet' : due.days < 0 ? 'late' : ''}>{order.cancelled ? 'Cancelled' : finished ? 'Finished' : `Due ${due.text}${order.dueTime ? `, by ${order.dueTime}` : ''}${order.fixed ? ' (fixed)' : ''}`}</span>
        <Link className="button" to={`/orders/${orderId}/edit`}>Edit order</Link>
      </header>
      <OrderGraph blobs={blobs} edges={edges} selected={adding ? DRAFT : (blob?.id ?? null)} dropped={adding?.at} onSelect={select}
        onAdd={(from, at) => add({ from: [from] }, at)} onInsert={(from, before) => add({ from: [from], before })} onConnect={connect} />
      <aside className="panel" aria-label="Details">
        {(adding || blob) && <button className="text back" onClick={() => select(null)}>Order overview</button>}
        {adding ? (
          <AddForm key={JSON.stringify(adding.spot)} state={state} tasks={tasks} orderId={orderId} spot={adding.spot} onPreview={setDraft} onDone={select} onCancel={() => select(null)} />
        ) : blob?.line ? (
          <LinePanel key={blob.id} {...common} line={blob.line} />
        ) : blob?.step ? (
          <StepPanel key={blob.id + JSON.stringify(blob.step.qty)} {...common} step={blob.step} />
        ) : blob?.task ? (
          <TaskPanel key={blob.id + JSON.stringify(blob.task.qty)} {...common} task={blob.task} tasks={tasks} />
        ) : (
          <Overview state={state} order={order} tasks={tasks} onSelect={select} />
        )}
      </aside>
    </main>
  )
}

function Overview({ state, order, tasks, onSelect }: { state: State; order: Order; tasks: Task[]; onSelect(id: string): void }) {
  const run = useRun()
  const history = stepsOf(state, order.id).filter((x) => x.status === 'done').sort((a, b) => a.at.localeCompare(b.at))
  const current = tasks.filter((t) => t.orderIds.includes(order.id) && (!t.after || t.kind === 'material'))
    .sort((a, b) => Number(b.kind === 'material') - Number(a.kind === 'material'))
  /** All of it, in one click. */
  const tick = (t: Task, status: Status) => run(
    () => (t.stepId ? api.finishStep(t.stepId, t.qty, 'Order graph', { who: myName() })
      : api.logStep({ kind: t.kind, title: titleFor(state, t, status), qty: t.qty, from: t.from, status, by: 'Order graph', who: myName() })),
    (s) => ({ text: `${s.title}: ${contents(state, s.qty)}` }))
  const total = orderTotal(state, order.id)
  const facts = [
    ['Contact', contactText(order.contact)], ['Delivery', order.delivery && HOW[order.delivery]], ['Address', order.address], ['Received', `${dayTime(order.received)}${order.source ? `, ${SOURCE[order.source].toLowerCase()}` : ''}`],
    ['Looked after by', order.responsible], ['Note', order.note],
  ].filter(([, v]) => v)
  return (
    <>
      {order.cancelled && <p className="late">Cancelled {dayTime(order.cancelled.at)}{order.cancelled.reason && `: ${order.cancelled.reason}`}</p>}
      {current.length > 0 && (
        <section>
          <h3>Where the order stands</h3>
          <ul className="todo">
            {current.map((t) => {
              const step = state.steps.find((s) => s.id === t.stepId)
              const material = t.kind === 'material'
              const look = step?.status === 'open' ? (material ? 'waiting' : 'open') : t.after ? 'later' : 'next'
              const status = material ? (step?.status === 'open' ? 'Awaiting materials' : 'To order') : step?.status === 'open' ? 'In progress' : 'Ready'
              return (
                <li key={t.key}>
                  <button className={look} onClick={() => onSelect(t.key)}>
                    <i /><span><small className="status-label">{status}</small>{step ? stepText(state, step, order.id) : taskText(state, t, order.id)}<small>{products(state, t.qty, order.id)}</small>{material && step && <small>{[step.facts.Supplier, step.facts.Expected && `Expected ${step.facts.Expected}`].filter(Boolean).join(" · ")}</small>}{t.after && <small>Waiting for an earlier step</small>}</span>
                  </button>
                  {material && !step ? <button className="tick" onClick={() => tick(t, 'open')}>Ordered</button>
                    : (!t.after || material) && <button className="tick" onClick={() => tick(t, 'done')} aria-label={`${step ? stepText(state, step, order.id) : taskText(state, t, order.id)}: ${material ? 'arrived' : 'done'}`}>{material ? 'Arrived' : 'Done'}</button>}
                </li>
              )
            })}
          </ul>
        </section>
      )}
      <section className="far">
        <h3>How far it is</h3>
        {activeLines(state, order.id).map((l) => (
          <div key={l.id}>
            <button className="text" onClick={() => onSelect(l.id)}>{count(l.qty, l)} {l.title}</button>
            <dl>
              {stagesOf(state, l, tasks).map((g) => (
                <div key={g.kind} className={g.done === g.total ? 'all' : g.done ? 'some' : ''}>
                  <dt>{TITLE[g.kind].done}</dt>
                  <dd><i><i style={{ width: `${(100 * g.done) / g.total}%` }} /></i>{g.done} of {count(g.total, l)}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </section>
      {history.length > 0 && (
        <section>
          <h3>How it was done</h3>
          <ol className="history">
            {history.map((x) => (
              <li key={x.id}>
                <button onClick={() => onSelect(x.id)}>
                  <time>{dayTime(x.at)}</time>
                  <span>{stepText(state, x, order.id)}<small>{[x.facts.Machine ?? x.facts.Supplier, x.note].filter(Boolean).join('. ')}</small></span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}
      <section>
        <h3>The order</h3>
        <dl>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
          {total.net > 0 && <>
            <div><dt>Without VAT</dt><dd>{money(total.net)}</dd></div>
            <div><dt>With VAT</dt><dd>{money(total.gross)}</dd></div>
          </>}
          {total.missing > 0 && <div><dt>Prices</dt><dd>{total.missing === 1 ? '1 product has' : `${total.missing} products have`} no price yet</dd></div>}
        </dl>
      </section>
      <footer className="more">
        <Link to={`/orders/${order.id}/add`}>Add a product</Link>
        <Link to={`/orders/new?again=${order.id}`}>Order the same again</Link>
        <Cancel key={String(!!order.cancelled)} id={order.id} what={`Order ${order.number}`} cancelled={!!order.cancelled} />
      </footer>
    </>
  )
}
