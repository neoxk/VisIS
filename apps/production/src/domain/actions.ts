// Everything that can change. Each function changes the state it is given, or throws and explains why not.
import { lineOf, ordersOf, sizesLeft, tasks, titleAs, titleFor } from './rules'
import type { Amounts, Kind, Line, State, Status, Step } from './types'

export interface NewStep {
  kind: Kind
  title: string
  qty: Amounts
  /** Steps, order lines or future work (task keys) it follows. */
  from: string[]
  /** Put it in between: the step or future work that has to wait for it. */
  before?: string
  status: Status
  by: string
  note?: string
  facts?: Record<string, string>
  who?: string
  plannedFor?: string
  sizes?: Record<string, Amounts>
}
/** What can be said when finishing something. */
export interface Finish { who?: string; sizes?: Record<string, Amounts> }
/** Makes ids. The hint lets a preview keep the ids that are already on screen. */
export type MakeId = (hint: string) => string

export const DRAFT = 'draft'

export function findStep(s: State, id: string): Step {
  const step = s.steps.find((x) => x.id === id)
  if (!step) throw new Error('This step no longer exists.')
  return step
}
export function checkQty(s: State, qty: Amounts) {
  const all = Object.entries(qty)
  if (!all.length) throw new Error('Nothing is left in this step. Give at least one product a quantity.')
  for (const [l, n] of all) checkCount(n, lineOf(s, l))
}
/** Pieces are whole; metres and hours don't have to be. */
export function checkCount(n: number, line: Pick<Line, 'unit' | 'title'>) {
  if (!(Number.isFinite(n) && n > 0)) throw new Error('Quantities must be above zero.')
  if ((line.unit ?? 'pcs') === 'pcs' && !Number.isInteger(n)) throw new Error(`${line.title} is counted in pieces, so the quantity must be a whole number.`)
}

/** Sizes that add up to the amount, as given or because it is all that was left. */
function sizesOf(s: State, kind: Kind, qty: Amounts, given: Record<string, Amounts> = {}) {
  const out: Record<string, Amounts> = {}
  for (const [l, n] of Object.entries(qty)) {
    const mine = given[l]
    const sizes = mine && Object.values(mine).reduce((a, b) => a + b, 0) === n ? mine : kind === 'problem' ? undefined : sizesLeft(s, lineOf(s, l), kind, n)
    if (sizes) out[l] = sizes
  }
  return Object.keys(out).length ? { sizes: out } : {}
}

/** Future work is worked out, not stored. When something gets attached to it, it is written down as planned. */
function writer(s: State, now: string, makeId: MakeId) {
  const known = tasks(s)
  const written = new Map<string, string>()
  const write = (id: string): string => {
    const task = known.find((t) => t.key === id)
    if (!task || task.stepId) return id
    const done = written.get(id)
    if (done) return done
    const step: Step = {
      id: makeId(id), kind: task.kind, title: titleFor(s, task, 'planned'), qty: { ...task.qty },
      from: task.from.map(write).filter((f) => !s.lines.some((l) => l.id === f)),
      status: 'planned', at: now, note: '', facts: {}, by: 'Worked out',
    }
    written.set(id, step.id)
    s.steps.push(step)
    return step.id
  }
  return { write, task: (id?: string) => known.find((t) => t.key === id) }
}

export function addStep(s: State, n: NewStep, now: string, makeId: MakeId): Step {
  checkQty(s, n.qty)
  const plan = writer(s, now, makeId)
  const target = plan.task(n.before)
  const from = [...new Set(n.from.map(plan.write))]
  const steps = from.filter((id) => !s.lines.some((l) => l.id === id)).map((id) => findStep(s, id))
  const fromSupply = steps.length > 0 && steps.every((x) => x.supply)
  const step: Step = {
    id: makeId(DRAFT), kind: n.kind, title: n.title, qty: n.qty, from: steps.map((x) => x.id), status: n.status,
    at: now, note: n.note ?? '', facts: n.facts ?? {}, by: n.by,
    ...(n.who && { who: n.who }), ...(n.plannedFor && { plannedFor: n.plannedFor }), ...(n.status === 'open' && { started: now }),
    ...(n.status === 'done' && sizesOf(s, n.kind, n.qty, n.sizes)),
  }

  if (n.before) {
    if (fromSupply) step.supply = true
    if (target && !target.stepId) {
      step.next = Object.fromEntries(Object.keys(n.qty).map((l) => [l, target.kind]))
    } else {
      const waiting = findStep(s, n.before)
      if (leadsTo(s, waiting.id, step.from)) throw new Error('That would run in a circle.')
      waiting.from = [...waiting.from.filter((f) => !step.from.includes(f)), step.id]
    }
  } else if (n.kind === 'material' && (!steps.length || fromSupply)) {
    step.supply = true // the shirts come in while the print is made
  }
  s.steps.push(step)
  return step
}

/** Finish started or planned work. Smaller amounts split it: the rest stays. */
export function finishStep(s: State, id: string, qty: Amounts, by: string, now: string, makeId: MakeId, more: Finish = {}): Step {
  checkQty(s, qty)
  const step = findStep(s, id)
  if (step.status === 'done') throw new Error('This step is already finished.')
  const rest: Amounts = {}
  for (const [l, planned] of Object.entries(step.qty)) if (planned > (qty[l] ?? 0)) rest[l] = Math.round((planned - (qty[l] ?? 0)) * 1000) / 1000
  const done: Step = {
    ...step, qty, status: 'done', at: now, title: titleAs(step.title, 'done'),
    facts: step.by === by ? step.facts : { ...step.facts, 'Finished from': by },
    ...(more.who && { who: more.who }), ...sizesOf(s, step.kind, qty, more.sizes),
  }
  if (!Object.keys(rest).length) return Object.assign(step, done)
  done.id = makeId(id)
  // Whatever waits for this step waits for both parts.
  for (const x of s.steps) if (x.status !== 'done' && x.from.includes(id)) x.from.push(done.id)
  step.qty = rest
  s.steps.push(done)
  return done
}

const leadsTo = (s: State, id: string, from: string[]): boolean =>
  from.some((f) => f === id || leadsTo(s, id, findStep(s, f).from))

/** `to` also follows `from`, and takes along products it didn't have yet. */
export function connect(s: State, from: string, to: string, now: string, makeId: MakeId): Step {
  if (s.lines.some((l) => l.id === to)) throw new Error(`${lineOf(s, to).title} was ordered. Everything starts there, so nothing can lead to it.`)
  const plan = writer(s, now, makeId)
  const line = s.lines.find((l) => l.id === from)
  const a = line ? null : findStep(s, plan.write(from))
  const b = findStep(s, plan.write(to))
  if (a && leadsTo(s, b.id, [a.id])) throw new Error(`${a.title} already comes after ${b.title}.`)
  const orders = ordersOf(s, b.qty)
  for (const [l, n] of Object.entries(a ? a.qty : { [line!.id]: line!.qty }))
    if (!(l in b.qty) && orders.includes(lineOf(s, l).orderId)) b.qty[l] = n
  if (a && !b.from.includes(a.id)) b.from.push(a.id)
  return b
}

export function disconnect(s: State, from: string, to: string): Step {
  const step = findStep(s, to)
  step.from = step.from.filter((f) => f !== from)
  return step
}

export function removeStep(s: State, id: string) {
  if (s.lines.some((l) => l.id === id)) {
    if (s.steps.some((x) => id in x.qty)) throw new Error('Work was already done for this product. Cancel it instead.')
    s.lines = s.lines.filter((l) => l.id !== id)
    return
  }
  const gone = findStep(s, id)
  s.steps = s.steps.filter((x) => x.id !== id)
  const shares = (x: Step, f: string) => Object.keys(findStep(s, f).qty).some((l) => l in x.qty)
  for (const x of s.steps)
    if (x.from.includes(id)) x.from = [...new Set(x.from.flatMap((f) => (f === id ? gone.from.filter((g) => shares(x, g)) : [f])))]
}

/** These products don't need that work: go straight to what comes after it. */
export function skip(s: State, key: string) {
  const task = tasks(s).find((t) => t.key === key)
  if (!task || task.stepId) throw new Error('This can’t be left out.')
  for (const l of Object.keys(task.qty)) {
    const line = lineOf(s, l)
    if (task.kind === 'material') delete line.needs
    else line.route = line.route.filter((k) => k !== task.kind)
  }
}

/** Everything in an order has happened, e.g. sold over the counter. */
export function completeOrder(s: State, orderId: string, by: string, now: string, makeId: MakeId) {
  for (let i = 0; i < 100; i++) {
    const t = tasks(s).find((x) => x.orderIds.includes(orderId) && !x.after)
    if (!t) return
    if (t.stepId) finishStep(s, t.stepId, t.qty, by, now, makeId)
    else addStep(s, { kind: t.kind, title: titleFor(s, t), qty: t.qty, from: t.from, status: 'done', by }, now, makeId)
  }
}
