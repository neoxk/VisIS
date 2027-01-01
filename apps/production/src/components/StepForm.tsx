import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { api } from '../data'
import type { NewStep } from '../domain/actions'
import { LABEL, TITLE, lineOf, nextOf, restOf, stepText, taskText, titleAs, titleFor, type Task } from '../domain/rules'
import { KINDS, type Amounts, type Kind, type State, type Status, type Step } from '../domain/types'
import { AmountFields, Together, amounts, sameWork, typed } from './AmountFields'
import { useRun } from './feedback'
import { myName } from './me'

/** Where a new step goes: after something, or in between. */
export interface Spot { from: string[]; before?: string }

const STATUS: Record<'material' | 'work', [Status, string][]> = {
  material: [['planned', 'To order'], ['open', 'Ordered'], ['done', 'Arrived']],
  work: [['planned', 'Planned'], ['open', 'Started'], ['done', 'Done']],
}
/** What is worth writing down per kind of work. */
const PRINTING = ['Machine', 'File']
const FACTS: Partial<Record<Kind, string[]>> = {
  material: ['Supplier', 'Expected'], dtf: PRINTING, wide: PRINTING, sheet: PRINTING, item: PRINTING, engrave: PRINTING, cut: ['Machine'], pack: ['Box'], deliver: ['Tracking number'], problem: ['Reason'], invoice: ['Invoice number'],
}
export const factsOf = (kind: Kind) => FACTS[kind] ?? []
export function FactFields({ kind, value, onChange }: { kind: Kind; value: Record<string, string>; onChange(v: Record<string, string>): void }) {
  return factsOf(kind).map((k) => (
    <label key={k}>{k}<input value={value[k] ?? ''} maxLength={120} placeholder={k === 'Expected' ? '30 Dec' : undefined} onChange={(e) => {
      const { [k]: _, ...rest } = value
      onChange(e.target.value ? { ...rest, [k]: e.target.value } : rest)
    }} /></label>
  ))
}
const statusesOf = (k: Kind) => STATUS[k === 'material' ? 'material' : 'work']

export function AddForm({ state, tasks, orderId, spot, onPreview, onDone, onCancel }: {
  state: State; tasks: Task[]; orderId: string; spot: Spot
  /** The graph shows the step while it is being filled in. */
  onPreview(step: NewStep): void; onDone(stepId: string): void; onCancel(): void
}) {
  const run = useRun()
  const start = useMemo(() => suggest(state, tasks, orderId, spot), [])
  const titleOf = (k: Kind, s: Status) => (k === 'material' ? TITLE[k][s] : titleFor(state, { kind: k, qty: start.qty }, s))
  const statusFor = (k: Kind): Status => (spot.before ? (k === 'material' ? 'open' : 'planned') : start.settled ? 'done' : 'planned')
  const [kind, setKind] = useState<Kind>(start.kind)
  const [status, setStatus] = useState<Status>(statusFor(start.kind))
  const [title, setTitle] = useState(titleOf(kind, status))
  const [qty, setQty] = useState(typed(start.qty))
  const [note, setNote] = useState('')
  const [facts, setFacts] = useState<Record<string, string>>({})
  const [plannedFor, setPlannedFor] = useState('')
  const [who, setWho] = useState(myName())
  const [together, setTogether] = useState<Task[]>([])

  const pickKind = (k: Kind) => {
    const s = statusFor(k)
    if (title === titleOf(kind, status)) setTitle(titleOf(k, s))
    setKind(k)
    setStatus(s)
    setTogether([])
    setFacts({})
  }
  const pickStatus = (s: Status) => { setStatus(s); setTitle(titleAs(title, s)) }

  const step = useMemo<NewStep>(() => ({
    kind, title, status, note, by: 'Order graph', before: spot.before, facts,
    ...(status === 'planned' ? { plannedFor } : { who: who.trim() }),
    qty: Object.assign({}, amounts(qty), ...together.map((t) => t.qty)), from: [...spot.from, ...together.flatMap((t) => t.from)],
  }), [kind, title, status, note, qty, together, facts, plannedFor, who])
  useEffect(() => onPreview(step), [step])

  async function submit(e: FormEvent) {
    e.preventDefault()
    const added = await run(() => api.logStep(step), (s) => ({ text: `${s.title} added` }))
    if (added) onDone(added.id)
  }
  return (
    <form className="step-form" onSubmit={submit}>
      <header>
        <h2>{spot.before ? 'Put in between' : 'Add a step'}</h2>
        <p className="of">{spot.before ? `After ${start.after}, before ${start.before}` : `After ${start.after}`}</p>
      </header>
      <KindSelect value={kind} onPick={pickKind} />
      <label>Name<input id="step-title" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={80} pattern=".*\S.*" /></label>
      <AmountFields state={state} orderId={orderId} value={qty} onChange={setQty} />
      {kind !== 'problem' && <Chips label="State" options={statusesOf(kind)} value={status} onPick={pickStatus} />}
      {status === 'planned' ? <label>Planned for<input type="date" value={plannedFor} onChange={(e) => setPlannedFor(e.target.value)} /></label>
        : <label>Who<input value={who} maxLength={60} onChange={(e) => setWho(e.target.value)} /></label>}
      <FactFields kind={kind} value={facts} onChange={setFacts} />
      <label>Note<textarea id="step-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      {!spot.before && status !== 'planned' && (
        <Together state={state} options={sameWork(tasks, kind).filter((t) => !Object.keys(t.qty).some((l) => l in qty))} picked={together} onChange={setTogether} />
      )}
      <footer>
        <button className="primary">Add</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </footer>
    </form>
  )
}

function suggest(state: State, tasks: Task[], orderId: string, { from, before }: Spot) {
  const mine = (q: Amounts): Amounts => Object.fromEntries(Object.entries(q).filter(([l]) => lineOf(state, l).orderId === orderId))
  const look = (id: string) => {
    const line = state.lines.find((l) => l.id === id)
    if (line) return { text: line.title, qty: { [id]: line.qty } as Amounts, kind: undefined, settled: true }
    const step = state.steps.find((s) => s.id === id)
    if (step) return { text: stepText(state, step, orderId), qty: mine(step.qty), kind: step.kind, settled: step.status === 'done' }
    const task = tasks.find((t) => t.key === id)!
    return { text: taskText(state, task, orderId), qty: mine(task.qty), kind: task.kind, settled: false }
  }
  const sources = from.map(look)
  const target = before ? look(before) : undefined
  const all: Amounts = Object.assign({}, ...sources.map((s) => s.qty))
  const common = {
    after: sources.map((s) => s.text).join(' and '), before: target?.text ?? '', settled: sources.every((s) => s.settled),
  }
  if (target) {
    const qty = Object.fromEntries(Object.entries(all).filter(([l]) => l in target.qty).map(([l, n]) => [l, Math.min(n, target.qty[l])]))
    const kind: Kind = target.kind && ['pack', 'deliver', 'fit', 'invoice'].includes(target.kind) ? 'make' : 'material'
    return { ...common, kind, qty: Object.keys(qty).length ? qty : target.qty }
  }
  const rest = mine(Object.assign({}, ...from.map((id) => restOf(state, id))))
  const kind = tasks.find((t) => !t.stepId && t.from.includes(from[0]) && t.orderIds.includes(orderId))?.kind
    ?? nextOf(state, from[0], Object.keys(all)[0]) ?? 'make'
  return { ...common, kind, qty: Object.keys(rest).length ? rest : all }
}

export function EditForm({ state, orderId, step, onClose }: { state: State; orderId: string; step: Step; onClose(): void }) {
  const run = useRun()
  const [kind, setKind] = useState(step.kind)
  const [status, setStatus] = useState(step.status)
  const [title, setTitle] = useState(step.title)
  const [qty, setQty] = useState(typed(step.qty))
  const [note, setNote] = useState(step.note)
  const [facts, setFacts] = useState(step.facts)
  const [plannedFor, setPlannedFor] = useState(step.plannedFor ?? '')
  const [who, setWho] = useState(step.who ?? '')
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (await run(() => api.editStep(step.id, { kind, status, title, qty: amounts(qty), note, facts, plannedFor: plannedFor || undefined, who: who.trim() || undefined }), () => ({ text: `${title} saved` }))) onClose()
  }
  return (
    <form className="step-form" onSubmit={submit}>
      <h2>Edit</h2>
      <KindSelect value={kind} onPick={setKind} />
      <label>Name<input id="step-title" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={80} pattern=".*\S.*" /></label>
      <AmountFields state={state} orderId={orderId} value={qty} onChange={setQty} />
      <Chips label="State" options={statusesOf(kind)} value={status} onPick={(s) => { setStatus(s); setTitle(titleAs(title, s)) }} />
      {status === 'planned' ? <label>Planned for<input type="date" value={plannedFor} onChange={(e) => setPlannedFor(e.target.value)} /></label>
        : <label>Who<input value={who} maxLength={60} onChange={(e) => setWho(e.target.value)} /></label>}
      <FactFields kind={kind} value={facts} onChange={setFacts} />
      <label>Note<textarea id="step-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <footer><button className="primary">Save</button><button type="button" onClick={onClose}>Cancel</button></footer>
    </form>
  )
}

const KindSelect = ({ value, onPick }: { value: Kind; onPick(k: Kind): void }) => (
  <label>Kind<select id="step-kind" value={value} onChange={(e) => onPick(e.target.value as Kind)}>{KINDS.map((k) => <option key={k} value={k}>{LABEL[k]}</option>)}</select></label>
)

function Chips<T extends string>({ label, options, value, onPick }: { label: string; options: [T, string][]; value: T; onPick(v: T): void }) {
  return (
    <div className="chips" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <label key={v}><input type="radio" name={label} checked={value === v} onChange={() => onPick(v)} /><span>{text}</span></label>
      ))}
    </div>
  )
}

/** Before this can be done, something else has to happen: goes after the work it follows, not after its supplies. */
export function spotBefore(state: State, target: { id: string; from: string[] }): Spot {
  const supply = (id: string) => !!state.steps.find((s) => s.id === id)?.supply
  const work = target.from.filter((id) => !supply(id))
  return { from: work.length ? work : target.from, before: target.id }
}
