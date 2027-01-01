import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { api } from '../data'
import { writeSizes } from '../domain/catalogue'
import { LABEL, contents, count, delivered, isActive, lineTotal, ordersOf, parentsOf, products, stepText, stepsOf, taskText, titleFor, type Task } from '../domain/rules'
import type { Line, State, Status, Step } from '../domain/types'
import { AmountFields, Together, amounts, sameWork, typed } from './AmountFields'
import { useRun } from './feedback'
import { day, dayTime, money } from './format'
import { myName } from './me'
import { EditForm, FactFields, spotBefore, type Spot } from './StepForm'

interface Common { state: State; orderId: string; onSelect(id: string | null): void; onAdd(spot: Spot): void }

/** Future work that nobody touched yet. */
export function TaskPanel({ state, orderId, task, tasks, onSelect, onAdd }: Common & { task: Task; tasks: Task[] }) {
  const run = useRun()
  const [qty, setQty] = useState(typed(task.qty))
  const [together, setTogether] = useState<Task[]>([])
  const [facts, setFacts] = useState<Record<string, string>>({})
  const text = taskText(state, task, orderId)
  const material = task.kind === 'material'

  async function log(status: Status) {
    const step = await run(() => api.logStep({
      kind: task.kind, title: titleFor(state, task, status), status, by: 'Order graph', who: myName(), facts,
      qty: Object.assign({}, amounts(qty), ...together.map((t) => t.qty)), from: [...task.from, ...together.flatMap((t) => t.from)],
    }), (s) => ({ text: `${s.title}: ${contents(state, s.qty)}` }))
    if (step) onSelect(step.id)
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); log('done') }}>
      <header><h2>{material ? titleFor(state, task, 'planned') : text}</h2><p className="of">{products(state, task.qty)}</p></header>
      {task.after && <p className="hint">Waits for {LABEL[task.after].toLowerCase()}.</p>}
      {!task.after && <p>{material ? 'Not ordered yet.' : 'Not started yet.'}</p>}
      <section className="by-hand">
        <AmountFields state={state} orderId={orderId} value={qty} onChange={setQty} />
        {!task.after && <Together state={state} options={sameWork(tasks, task.kind, task.key)} picked={together} onChange={setTogether} />}
        {(material || task.kind === 'deliver' || task.kind === 'invoice') && <div className="step-form"><FactFields kind={task.kind} value={facts} onChange={setFacts} /></div>}
        <div className="row">
          {material ? <>
            <button type="button" className="primary" onClick={() => log('open')}>Record as ordered</button>
            <button>Record arrival</button>
          </> : <>
            <button className="primary">Done</button>
            <button type="button" onClick={() => log('open')}>Started</button>
          </>}
        </div>
      </section>
      <footer className="more">
        <button type="button" className="text" onClick={() => onAdd(spotBefore(state, { id: task.key, from: task.from }))}>Something has to happen first</button>
        {task.kind !== 'invoice' && (
          <button type="button" className="text" onClick={async () => {
            await run(() => api.skip(task.key), () => ({ text: `${LABEL[task.kind]} left out` }))
            onSelect(null)
          }}>Not needed for this order</button>
        )}
      </footer>
    </form>
  )
}

/** Something that happened, is happening, or was written down for later. */
export function StepPanel({ state, orderId, step, onSelect, onAdd }: Common & { step: Step }) {
  const run = useRun()
  const [editing, setEditing] = useState(false)
  const [qty, setQty] = useState(typed(step.qty))
  if (editing) return <EditForm state={state} orderId={orderId} step={step} onClose={() => setEditing(false)} />

  const material = step.kind === 'material'
  const others = ordersOf(state, step.qty).filter((o) => o !== orderId)
  const before = stepsOf(state, orderId).filter((x) => step.from.includes(x.id))
  const after = stepsOf(state, orderId).filter((x) => x.from.includes(step.id))
  const several = Object.keys(step.qty).length > 1

  async function finish(e: FormEvent) {
    e.preventDefault()
    const done = await run(() => api.finishStep(step.id, amounts(qty), 'Order graph', { who: myName() }), (s) => ({ text: `${s.title}: ${contents(state, s.qty)}` }))
    if (done) onSelect(done.id)
  }
  const facts: [string, string][] = [
    ...(step.status === 'planned' ? [] : [[step.status === 'open' ? 'Since' : 'Done', dayTime(step.at)] as [string, string]]),
    ...(step.by === 'Worked out' ? [] : [['Logged from', step.by] as [string, string]]),
    ...(step.status === 'done' && step.started ? [['Started', dayTime(step.started)] as [string, string]] : []),
    ...(step.status === 'planned' && step.plannedFor ? [['Planned for', day(step.plannedFor)] as [string, string]] : []),
    ...(step.who ? [['Who', step.who] as [string, string]] : []),
    ...Object.entries(step.sizes ?? {}).filter(([l]) => state.lines.some((x) => x.id === l && x.orderId === orderId)).map(([, sizes]) => ['Sizes', writeSizes(sizes)] as [string, string]),
    ...Object.entries(step.facts),
  ]
  return (
    <form onSubmit={finish}>
      <header><h2>{stepText(state, step, orderId)}</h2>{several && <p className="of">{contents(state, step.qty, orderId)}</p>}</header>
      {material && step.status !== 'done' && <p className={step.status === 'open' ? 'awaiting' : 'hint'}>{step.status === 'open' ? 'Awaiting materials' : 'Not ordered yet'}</p>}
      {step.note && <p>{step.note}</p>}
      {facts.length > 0 && <dl>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
      {others.length > 0 && (
        <section>
          <h3>Together with</h3>
          <ul className="links">
            {others.map((o) => <li key={o}><Link to={`/orders/${o}`}>{state.orders.find((x) => x.id === o)?.customer}</Link><small>{contents(state, step.qty, o)}</small></li>)}
          </ul>
        </section>
      )}
      <Neighbours title="Comes after" steps={before} onSelect={onSelect} text={(x) => stepText(state, x, orderId)}
        onCut={before.length > 1 ? (x) => run(() => api.disconnect(x.id, step.id), () => ({ text: `${step.title} no longer follows ${x.title}` })) : undefined} />
      <Neighbours title="Led to" steps={after} onSelect={onSelect} text={(x) => stepText(state, x, orderId)} />
      {step.status !== 'done' && (
        <section className="by-hand">
        <AmountFields state={state} orderId={orderId} value={qty} onChange={setQty} />
        <div className="row">
          <button className="primary">{material ? 'Record arrival' : 'Done'}</button>
          {step.status === 'planned' && <button type="button" onClick={() => run(() => api.startStep(step.id), (s) => ({ text: s.title }))}>{material ? 'Record as ordered' : 'Started'}</button>}
        </div>
        </section>
      )}
      <footer className="more">
        <button type="button" className="text" onClick={() => onAdd({ from: [step.id] })}>Add what follows</button>
        {step.status !== 'done' && <button type="button" className="text" onClick={() => onAdd(spotBefore(state, { id: step.id, from: parentsOf(state, step) }))}>Something has to happen first</button>}
        <button type="button" className="text" onClick={() => setEditing(true)}>Edit</button>
        <button type="button" className="text" onClick={async () => {
          await run(() => api.removeStep(step.id), () => ({ text: `${step.title} deleted` }))
          onSelect(null)
        }}>Delete</button>
      </footer>
    </form>
  )
}

/** What the customer ordered. */
export function LinePanel({ state, orderId, line, onSelect, onAdd }: Common & { line: Line }) {
  const run = useRun()
  const total = lineTotal(line)
  const facts: [string, string][] = [
    ...Object.entries(line.details ?? {}), ...(line.note ? [['Note', line.note] as [string, string]] : []), ...(line.due ? [['Due', day(line.due)] as [string, string]] : []),
    ['Price', line.price === undefined ? 'Not known yet' : `${money(line.price)}${line.discount ? `, ${line.discount} % off` : ''}`],
    ...(total === undefined ? [] : [['Without VAT', money(total)] as [string, string]]),
  ]
  const worked = state.steps.some((x) => line.id in x.qty)
  return (
    <>
      <header><h2>{line.title}</h2><p className="of">{delivered(state, line)} of {count(line.qty, line)} delivered</p></header>
      {line.cancelled && <p className="late">Cancelled {day(line.cancelled.at)}{line.cancelled.reason && `: ${line.cancelled.reason}`}</p>}
      <dl>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <div className="row"><Link className="button" to={`/orders/${orderId}/lines/${line.id}`}>Change</Link></div>
      <footer className="more">
        {isActive(state, line) && <button type="button" className="text" onClick={() => onAdd({ from: [line.id] })}>Add what follows</button>}
        {!worked && (
          <button type="button" className="text" onClick={async () => {
            await run(() => api.removeStep(line.id), () => ({ text: `${line.title} deleted` }))
            onSelect(null)
          }}>Delete</button>
        )}
        {(worked || line.cancelled) && <Cancel key={String(!!line.cancelled)} id={line.id} what={line.title} cancelled={!!line.cancelled} />}
      </footer>
    </>
  )
}

/** For an order or one of its products. What was done stays. */
export function Cancel({ id, what, cancelled }: { id: string; what: string; cancelled: boolean }) {
  const run = useRun()
  const [reason, setReason] = useState<string | null>(null)
  if (cancelled) return <button type="button" className="text" onClick={() => run(() => api.cancel(id), () => ({ text: `${what} taken up again` }))}>Take it up again</button>
  if (reason === null) return <button type="button" className="text" onClick={() => setReason('')}>Cancel {what.startsWith('Order') ? 'the order' : 'this product'}</button>
  return (
    <form className="cancel-form" onSubmit={(e) => { e.preventDefault(); run(() => api.cancel(id, reason), () => ({ text: `${what} cancelled` })) }}>
      <label>Why<input autoFocus value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></label>
      <div className="row"><button className="primary">Cancel {what.startsWith('Order') ? 'the order' : 'it'}</button><button type="button" onClick={() => setReason(null)}>Keep it</button></div>
    </form>
  )
}

function Neighbours({ title, steps, text, onSelect, onCut }: { title: string; steps: Step[]; text(x: Step): string; onSelect(id: string): void; onCut?(x: Step): void }) {
  if (!steps.length) return null
  return (
    <section>
      <h3>{title}</h3>
      <ul className="links">
        {steps.map((x) => (
          <li key={x.id}>
            <button type="button" className="text" onClick={() => onSelect(x.id)}>{text(x)}</button>
            {onCut && <button type="button" className="text" onClick={() => onCut(x)} aria-label={`Disconnect ${x.title}`}>Disconnect</button>}
          </li>
        ))}
      </ul>
    </section>
  )
}
