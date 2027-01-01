// Business rules. Pure functions over the state: no React, no storage.
import type { Amounts, Kind, Line, State, Status, Step } from './types'

interface Wording { label: string; verb: string; open: string; done: string }
const WORK: Record<Kind, Wording> = {
  prepare: { label: 'Artwork', verb: 'prepare', open: 'Preparing', done: 'Artwork ready' },
  material: { label: 'Material', verb: 'order', open: 'Material ordered', done: 'Material arrived' },
  dtf: { label: 'DTF print', verb: 'print', open: 'DTF printing', done: 'DTF printed' },
  wide: { label: 'Large print', verb: 'print', open: 'Printing', done: 'Printed' },
  sheet: { label: 'Sheet print', verb: 'print', open: 'Printing', done: 'Printed' },
  item: { label: 'Item print', verb: 'print', open: 'Printing', done: 'Printed' },
  engrave: { label: 'Engraving', verb: 'engrave', open: 'Engraving', done: 'Engraved' },
  laminate: { label: 'Laminating', verb: 'laminate', open: 'Laminating', done: 'Laminated' },
  mount: { label: 'Mounting', verb: 'mount', open: 'Mounting', done: 'Mounted' },
  cut: { label: 'Cutting', verb: 'cut', open: 'Cutting', done: 'Cut' },
  fold: { label: 'Folding', verb: 'fold', open: 'Folding', done: 'Folded' },
  hem: { label: 'Hemming', verb: 'hem', open: 'Hemming', done: 'Hemmed' },
  eyelets: { label: 'Eyelets', verb: 'punch', open: 'Punching', done: 'Punched' },
  press: { label: 'Pressing', verb: 'press', open: 'Pressing', done: 'Pressed' },
  assemble: { label: 'Assembly', verb: 'assemble', open: 'Assembling', done: 'Assembled' },
  make: { label: 'Other work', verb: 'make', open: 'Making', done: 'Made' },
  pack: { label: 'Packing', verb: 'pack', open: 'Packing', done: 'Packed' },
  fit: { label: 'Fitting', verb: 'fit', open: 'Fitting', done: 'Fitted' },
  deliver: { label: 'Delivery', verb: 'deliver', open: 'Delivering', done: 'Delivered' },
  invoice: { label: 'Invoicing', verb: 'invoice', open: 'Invoicing', done: 'Invoiced' },
  problem: { label: 'Problem', verb: 'fix', open: 'Problem', done: 'Problem' },
}
export const LABEL = Object.fromEntries(Object.entries(WORK).map(([k, w]) => [k, w.label])) as Record<Kind, string>
export const TITLE = Object.fromEntries(Object.entries(WORK).map(([k, w]) =>
  [k, { planned: k === 'material' ? 'Material to order' : w.open, open: w.open, done: w.done }])) as Record<Kind, Record<Status, string>>
/** Word by word: Pressing, Pressed */
const WORDS = Object.values(WORK).map((w): [string, string, string] => [w.verb, ...([w.open, w.done].map((t) => t.split(' ').at(-1)!.toLowerCase()) as [string, string])])
  .filter(([, open, done]) => open !== done && open !== 'ordered' && done !== 'ready')
const lastWord = (title: string) => title.split(' ').at(-1)!.toLowerCase()
/** Same work, worded for another state: Pressing, Pressed; shirts to order, ordered, arrived. */
export function titleAs(title: string, status: Status): string {
  if (/ (to order|ordered|arrived)$/.test(title))
    return title.replace(/ (to order|ordered|arrived)$/, { planned: ' to order', open: ' ordered', done: ' arrived' }[status])
  if (title === WORK.prepare.open || title === WORK.prepare.done) return TITLE.prepare[status]
  const word = WORDS.find((w) => w.slice(1).includes(lastWord(title)))
  if (!word) return title
  const cut = title.length - lastWord(title).length
  const to = word[status === 'done' ? 2 : 1]
  return title.slice(0, cut) + (cut ? to : to[0].toUpperCase() + to.slice(1))
}

/** Work that is done once for the whole order rather than per product. */
const TOGETHER: Kind[] = ['pack', 'fit', 'deliver', 'invoice']
/** Where something that has to come in is used, if nobody said. */
const supplyFor = (line: Line): Kind | undefined =>
  line.needs?.before ?? line.route.find((k) => k === 'press') ?? line.route.find((k) => k !== 'prepare')

const uniq = <T,>(a: T[]) => [...new Set(a)]
export const linesOf = (s: State, orderId: string) => s.lines.filter((l) => l.orderId === orderId)
/** Cancelled products and orders keep their history, but have no work left. */
export const isActive = (s: State, line: Line) => !line.cancelled && !s.orders.find((o) => o.id === line.orderId)?.cancelled
export const activeLines = (s: State, orderId: string) => linesOf(s, orderId).filter((l) => !l.cancelled)
/** The earliest date anything in it is needed. */
export const dueOf = (s: State, qty: Amounts) =>
  Object.keys(qty).map((l) => lineOf(s, l)).map((l) => l.due ?? s.orders.find((o) => o.id === l.orderId)?.due ?? '').sort()[0] ?? ''

/** Without VAT. Undefined while there is no price. */
export const lineTotal = (l: Pick<Line, 'price' | 'qty' | 'discount'>) =>
  l.price === undefined ? undefined : Math.round(l.price * l.qty * (100 - (l.discount ?? 0)) + 1e-6) / 100
export function orderTotal(s: State, orderId: string) {
  const lines = activeLines(s, orderId)
  const net = lines.reduce((n, l) => n + (lineTotal(l) ?? 0), 0)
  const byRate = new Map<number, number>()
  for (const l of lines) byRate.set(l.vat ?? 0, (byRate.get(l.vat ?? 0) ?? 0) + (lineTotal(l) ?? 0))
  const vat = [...byRate].reduce((n, [rate, sum]) => n + Math.round(sum * rate) / 100, 0)
  return { net, vat, gross: net + vat, missing: lines.filter((l) => l.price === undefined).length }
}

/** Which sizes are still to go through this work. Only known when all of it so far was recorded by size. */
export function sizesLeft(s: State, line: Line, kind: Kind, n: number): Amounts | undefined {
  const ordered = line.spec?.sizes as Amounts | undefined
  if (!ordered || !Object.keys(ordered).length) return
  const left = { ...ordered }
  for (const x of s.steps)
    if (x.kind === kind && x.status === 'done' && line.id in x.qty) {
      if (!x.sizes?.[line.id]) return
      for (const [size, k] of Object.entries(x.sizes[line.id])) left[size] = (left[size] ?? 0) - k
    }
  const all = Object.entries(left).filter(([, k]) => k !== 0)
  return all.every(([, k]) => k > 0) && all.reduce((t, [, k]) => t + k, 0) === n ? Object.fromEntries(all) : undefined
}

const round = (n: number) => Math.round(n * 1000) / 1000
/** "8.7 m", "30" */
export const count = (n: number, line?: Line) => `${round(n)}${line?.unit && line.unit !== 'pcs' ? ` ${line.unit}` : ''}`
export const lineOf = (s: State, id: string) => s.lines.find((l) => l.id === id)!
export const stepsOf = (s: State, orderId: string) => {
  const mine = new Set(linesOf(s, orderId).map((l) => l.id))
  return s.steps.filter((x) => Object.keys(x.qty).some((l) => mine.has(l)))
}
export const ordersOf = (s: State, qty: Amounts) => uniq(Object.keys(qty).map((l) => lineOf(s, l).orderId))

/** What a step directly follows, order lines included. */
export function parentsOf(s: State, x: Step): string[] {
  const steps = s.steps.filter((p) => x.from.includes(p.id))
  const bare = Object.keys(x.qty).filter((l) => !steps.some((p) => l in p.qty))
  return [...steps.map((p) => p.id), ...bare]
}

interface Source {
  id: string
  kind: Kind | 'line'
  supply: boolean
  done: boolean
  /** Not taken further yet. */
  rest: number
  next?: Kind
  /** Kinds of work already behind it. */
  past: Set<Kind>
}

/** Follows one order line through everything that happened, to see how much is where. */
function sources(s: State, line: Line): Source[] {
  const steps = s.steps.filter((x) => line.id in x.qty)
  const byId = new Map(steps.map((x) => [x.id, x]))
  const next = (past: Set<Kind>) => {
    // An early invoice doesn't move the work along
    const far = Math.max(-1, ...[...past].filter((k) => k !== 'invoice').map((k) => line.route.indexOf(k)))
    return line.route.slice(far + 1).find((k) => !past.has(k))
  }
  const start: Source = { id: line.id, kind: 'line', supply: false, done: true, rest: line.qty, next: next(new Set()), past: new Set() }
  const found = new Map<string, Source>()
  const take = (from: Source[], n: number) => {
    for (const f of from) { const part = Math.min(f.rest, n); f.rest = round(f.rest - part); n = round(n - part) }
  }
  const visit = (x: Step): Source => {
    const known = found.get(x.id)
    if (known) return known
    const parents = x.from.filter((f) => byId.has(f)).map((f) => visit(byId.get(f)!))
    const supplies = parents.filter((p) => p.supply)
    const work = parents.filter((p) => !p.supply)
    const n = x.qty[line.id]
    take(supplies, n)
    if (!x.supply) take(work.length ? work : [start], n)
    const me: Source = {
      id: x.id, kind: x.kind, supply: !!x.supply, done: x.status === 'done', rest: n,
      // Something went wrong: these pieces go through the shop again
      past: new Set(x.kind === 'problem' ? ['problem', 'prepare'] : [x.kind, ...parents.flatMap((p) => [...p.past])]),
    }
    found.set(x.id, me)
    return me
  }
  steps.forEach(visit)

  for (const x of steps) {
    const me = found.get(x.id)!
    const usual = x.supply ? supplyFor(line) : next(me.past)
    // The rest of a split job goes the way its first part went.
    const went = x.supply || x.kind === 'problem' ? undefined
      : steps.filter((y) => y !== x && y.kind === x.kind && !y.supply)
        .flatMap((y) => steps.filter((c) => c.from.includes(y.id) && !c.supply && c.kind !== 'invoice').map((c) => c.kind))
        .find((k) => line.route.indexOf(k) > line.route.indexOf(x.kind) && !me.past.has(k))
    me.next = x.next?.[line.id] ?? went ?? usual
  }
  return [start, ...found.values()]
}

/** What can be taken further from a step (or order line). */
export function restOf(s: State, id: string): Amounts {
  const out: Amounts = {}
  for (const l of s.lines) {
    const n = sources(s, l).find((x) => x.id === id)?.rest
    if (n) out[l.id] = n
  }
  return out
}
export const nextOf = (s: State, id: string, lineId: string): Kind | undefined =>
  sources(s, lineOf(s, lineId)).find((x) => x.id === id)?.next

/** Something still to be done, now or later. Worked out from what happened; only stored once somebody changes it. */
export interface Task {
  key: string
  kind: Kind
  orderIds: string[]
  qty: Amounts
  /** Set when it is stored: started, or written down as planned. */
  stepId?: string
  /** Steps, order lines or other tasks this follows. */
  from: string[]
  /** Set when it can't be done yet: the kind of work it waits for. */
  after?: Kind
}

/** The road ahead of one line, up to the invoice. */
function ahead(s: State, line: Line, add: (t: Task) => void) {
  const all = sources(s, line).filter((x) => x.rest > 0 && x.next)
  if (line.needs) {
    const seen = s.steps.filter((x) => x.supply && x.kind === 'material' && line.id in x.qty).reduce((n, x) => n + x.qty[line.id], 0)
    const missing = round(line.qty - seen)
    if (missing > 0) {
      const key = `${line.id}/material/now`
      add({ key, kind: 'material', orderIds: [line.orderId], qty: { [line.id]: missing }, from: [line.id] })
      all.push({ id: key, kind: 'material', supply: true, done: false, rest: missing, next: line.needs.before, past: new Set() })
    }
  }
  let supplies: Source[] = []
  for (const kind of line.route) {
    const work = all.filter((x) => !x.supply && x.next === kind)
    supplies.push(...all.filter((x) => x.supply && x.next === kind))
    const sum = (a: Source[]) => round(a.reduce((n, x) => n + x.rest, 0))
    const total = sum(work)
    if (!total) continue // supplies wait for the next kind of work

    const ready = Math.min(sum(work.filter((x) => x.done)), supplies.length ? sum(supplies.filter((x) => x.done)) : Infinity)
    const piece = (n: number, now: boolean) => {
      if (!n) return
      const from = [work, supplies].flatMap((group) => {
        let left = n
        const used: Source[] = []
        for (const x of now ? group.filter((g) => g.done) : [...group].sort((a, b) => Number(a.done) - Number(b.done))) {
          const part = Math.min(x.rest, left)
          if (part > 0) { x.rest = round(x.rest - part); left = round(left - part); used.push(x) }
        }
        return used
      })
      const waits = from.find((x) => !x.done && x.supply) ?? from.find((x) => !x.done)
      const key = [TOGETHER.includes(kind) ? line.orderId : line.id, kind, now ? 'now' : 'later'].join('/')
      add({
        key, kind, orderIds: [line.orderId], qty: { [line.id]: n }, from: from.map((x) => x.id),
        after: now ? undefined : ((waits?.kind as Kind | undefined) ?? 'material'),
      })
      const past = new Set<Kind>([kind, ...from.flatMap((x) => [...x.past])])
      const next = line.route.slice(line.route.indexOf(kind) + 1).find((k) => !past.has(k))
      if (next) all.push({ id: key, kind, supply: false, done: false, rest: n, next, past })
    }
    piece(ready, true)
    piece(round(total - ready), false)
    supplies = []
  }
}

export function tasks(s: State): Task[] {
  const active = s.lines.filter((l) => isActive(s, l))
  const ids = new Set(active.map((l) => l.id))
  const out: Task[] = s.steps.filter((x) => x.status !== 'done' && Object.keys(x.qty).some((l) => ids.has(l))).map((x) => {
    const qty = Object.fromEntries(Object.entries(x.qty).filter(([l]) => ids.has(l)))
    return {
      key: x.id, stepId: x.id, kind: x.kind, qty, from: parentsOf(s, x), orderIds: ordersOf(s, qty),
      after: x.status === 'planned' ? s.steps.find((p) => x.from.includes(p.id) && p.status !== 'done')?.kind : undefined,
    }
  })
  for (const line of active)
    ahead(s, line, (t) => {
      const same = out.find((x) => x.key === t.key)
      if (!same) return void out.push(t)
      same.qty = { ...same.qty, ...t.qty }
      same.from = uniq([...same.from, ...t.from])
    })
  return out.sort((a, b) => Number(!!a.after) - Number(!!b.after) || dueOf(s, a.qty).localeCompare(dueOf(s, b.qty)))
}

/** An order is finished when it has been worked on and nothing is left to do. */
export const isFinished = (s: State, orderId: string, all = tasks(s)) =>
  stepsOf(s, orderId).length > 0 && !all.some((t) => t.orderIds.includes(orderId))

export const delivered = (s: State, line: Line) =>
  Math.min(line.qty, s.steps.filter((x) => x.kind === 'deliver' && x.status === 'done').reduce((n, x) => n + (x.qty[line.id] ?? 0), 0))

export interface Stage { kind: Kind; done: number; total: number }
/** How far a product is: how much of it is through each kind of work. Work it doesn't need is left out. */
export function stagesOf(s: State, line: Line, all = tasks(s)): Stage[] {
  return [...(line.needs ? ['material' as const] : []), ...line.route].flatMap((kind) => {
    const open = all.filter((t) => t.kind === kind && line.id in t.qty)
    const left = Math.min(line.qty, open.reduce((n, t) => n + t.qty[line.id], 0))
    return [{ kind, done: round(line.qty - left), total: line.qty }]
  })
}

/** Reuse the wording already used for this product ("Pressed"), else the default. */
export function titleFor(s: State, t: Pick<Task, 'kind' | 'qty'>, status: Status = 'done'): string {
  const line = lineOf(s, Object.keys(t.qty)[0])
  if (t.kind === 'material' && line.needs) return titleAs(`${line.needs.title} ordered`, status)
  const like = s.steps.find((x) => x.kind === t.kind && x.status === 'done' && !x.next && !/, (box|part)/.test(x.title) && Object.keys(t.qty).some((l) => l in x.qty))
  return titleAs(like?.title ?? TITLE[t.kind][status], status)
}

// Wording ------------------------------------------------------------------

/** Nothing for a single piece */
const amountOf = (s: State, l: string, n: number) => (count(n, lineOf(s, l)) === '1' ? '' : `${count(n, lineOf(s, l))} `)

/** "30 T-shirts + Banner 3 × 1 m", for one order or for all */
export const contents = (s: State, qty: Amounts, orderId?: string) =>
  Object.entries(qty).filter(([l]) => !orderId || lineOf(s, l).orderId === orderId)
    .map(([l, n]) => `${amountOf(s, l, n)}${lineOf(s, l).title.split(',')[0]}`).join(' + ')

/** What a piece of work is about, when its amount is already next to it. */
export function products(s: State, qty: Amounts, orderId?: string) {
  const mine = Object.keys(qty).filter((l) => !orderId || lineOf(s, l).orderId === orderId)
  return mine.length === 1 ? lineOf(s, mine[0]).title : contents(s, qty, orderId)
}

function counted(s: State, qty: Amounts, orderId: string | undefined, text: string, bare = text) {
  const mine = Object.entries(qty).filter(([l]) => !orderId || lineOf(s, l).orderId === orderId)
  const amount = mine.length === 1 ? amountOf(s, ...mine[0]) : ''
  return amount ? amount + text : bare
}
/** "20 to press". With several products the amounts are left to contents(). */
export function taskText(s: State, t: Pick<Task, 'kind' | 'qty'>, orderId?: string, title = titleFor(s, t)): string {
  const verb = t.kind === 'prepare' || t.kind === 'material' ? WORK[t.kind].verb : (WORDS.find((w) => w.slice(1).includes(lastWord(title)))?.[0] ?? WORK[t.kind].verb)
  return counted(s, t.qty, orderId, `to ${verb}`, `To ${verb}`)
}
/** "30 Pressed", "20 to press", "Packed, box 1" */
export function stepText(s: State, x: Step, orderId?: string): string {
  if (x.status === 'planned' && WORDS.some((w) => w.slice(1).includes(lastWord(x.title)))) return taskText(s, x, orderId, x.title)
  return counted(s, x.qty, orderId, x.title)
}

/** 0 to 1: how much of all the work in an order is behind it. */
export function progressOf(s: State, orderId: string, all = tasks(s)): number {
  const stages = activeLines(s, orderId).flatMap((l) => stagesOf(s, l, all))
  return stages.length ? stages.reduce((n, g) => n + g.done / g.total, 0) / stages.length : 0
}
