// Stand-in for the backend: keeps everything in browser storage.
import * as actions from '../domain/actions'
import { checkProduct } from '../domain/catalogue'
import { titleAs } from '../domain/rules'
import type { Customer, Line, Order, State } from '../domain/types'
import type { NewLine, OrderFields, ProductionApi } from './api'

const KEY = 'visis-production-v4'

export function localNow(d = new Date()): string {
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}
// Not crypto.randomUUID: browsers only offer it on https, and the LAN is plain http.
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8)

export function createFakeApi(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  seed: State,
): ProductionApi & { reload(): void } {
  const listeners = new Set<() => void>()
  let history: State[] = []
  let state = load()

  function load(): State {
    try {
      const saved = JSON.parse(storage.getItem(KEY) ?? 'null')
      if (['customers', 'products', 'orders', 'lines', 'steps'].every((k) => Array.isArray(saved?.[k]))) return saved
    } catch { /* unreadable: start from the samples */ }
    return structuredClone(seed)
  }
  function set(next: State) {
    storage.setItem(KEY, JSON.stringify(next))
    state = next
    listeners.forEach((l) => l())
  }
  /** Change a copy, so a failed action leaves nothing behind. */
  function change<T>(fn: (draft: State) => T): T {
    const draft = structuredClone(state)
    const result = fn(draft)
    history = [...history.slice(-49), state]
    set(draft)
    return result
  }
  function makeLine(orderId: string, l: NewLine): Line {
    const line: Line = { ...l, id: newId(), orderId, note: l.note ?? '', at: localNow() }
    if (!line.title.trim()) throw new Error('Give every product a name.')
    if (!line.route.length) throw new Error(`${line.title} needs at least one step.`)
    actions.checkCount(line.qty, line)
    return line
  }
  /** The customer with this name; a new one is added. */
  function customerFor(s: State, o: OrderFields): Pick<Order, 'customerId' | 'customer'> {
    const name = o.customer.trim()
    if (!name) throw new Error('Say who the customer is.')
    const same = (x?: string) => x?.trim().toLowerCase() === name.toLowerCase()
    let c = s.customers.find((x) => same(x.name)) ?? s.customers.find((x) => same(x.short))
    if (!c) {
      c = { id: newId(), kind: 'company', name, contacts: o.contact ? [o.contact] : [], ...(o.address && { deliveryAddresses: [o.address] }), ...(o.delivery && { delivery: o.delivery }) } satisfies Customer
      s.customers.push(c)
    }
    return { customerId: c.id, customer: c.short || c.name }
  }
  function put<T extends { id: string }>(list: T[], item: T) {
    const at = list.findIndex((x) => x.id === item.id)
    if (at < 0) list.push(item)
    else list[at] = item
    return item
  }

  return {
    getState: () => state,
    subscribe(l) {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    reload() {
      history = []
      state = load()
      listeners.forEach((l) => l())
    },

    createOrder: async (o) =>
      change((s) => {
        if (!o.lines.length) throw new Error('An order needs at least one line.')
        const id = newId()
        const number = String(Math.max(1000, ...s.orders.map((x) => Number(x.number))) + 1)
        const { lines, handedOver, ...rest } = o
        const order: Order = { ...rest, id, number, received: localNow(), ...customerFor(s, o) }
        s.orders.push(order)
        s.lines.push(...lines.map((l) => makeLine(id, l)))
        if (handedOver) actions.completeOrder(s, id, 'Counter', localNow(), newId)
        return order
      }),
    addLine: async (orderId, line) =>
      change((s) => {
        const made = makeLine(orderId, line)
        s.lines.push(made)
        return made
      }),
    editLine: async (id, c) =>
      change((s) => {
        const line = s.lines.find((l) => l.id === id)
        if (!line) throw new Error('This product no longer exists.')
        Object.assign(line, c)
        if (!line.title.trim()) throw new Error('Give every product a name.')
        if (!line.route.length) throw new Error(`${line.title} needs at least one step.`)
        actions.checkCount(line.qty, line)
        return line
      }),
    editOrder: async (id, fields) =>
      change((s) => {
        const at = s.orders.findIndex((o) => o.id === id)
        if (at < 0) throw new Error('This order no longer exists.')
        const { number, received, cancelled } = s.orders[at]
        return s.orders[at] = { ...fields, id, number, received, ...(cancelled && { cancelled }), ...customerFor(s, fields) }
      }),
    cancel: async (id, reason) =>
      change((s) => {
        const it = s.orders.find((o) => o.id === id) ?? s.lines.find((l) => l.id === id)
        if (!it) throw new Error('This no longer exists.')
        if (reason === undefined) delete it.cancelled
        else it.cancelled = { at: localNow(), reason: reason.trim() }
      }),
    saveCustomer: async (c) =>
      change((s) => {
        if (!c.name.trim()) throw new Error('A customer needs a name.')
        if (s.customers.some((x) => x.id !== c.id && x.name.trim().toLowerCase() === c.name.trim().toLowerCase())) throw new Error(`There already is a customer called ${c.name}.`)
        return put(s.customers, { ...c, id: c.id || newId() })
      }),
    saveProduct: async (p) =>
      change((s) => {
        checkProduct(p)
        return put(s.products, { ...p, id: p.id || newId() })
      }),

    logStep: async (n) => change((s) => actions.addStep(s, n, localNow(), newId)),
    startStep: async (id) =>
      change((s) => {
        const step = actions.findStep(s, id)
        return Object.assign(step, { status: 'open', at: localNow(), started: localNow(), title: titleAs(step.title, 'open') })
      }),
    finishStep: async (id, qty, by, more) => change((s) => actions.finishStep(s, id, qty, by, localNow(), newId, more)),
    editStep: async (id, c) =>
      change((s) => {
        if (c.qty) actions.checkQty(s, c.qty)
        const step = actions.findStep(s, id)
        // Other amounts or other work: the sizes no longer fit
        if ((c.qty && JSON.stringify(c.qty) !== JSON.stringify(step.qty)) || (c.kind && c.kind !== step.kind)) delete step.sizes
        return Object.assign(step, c)
      }),
    connect: async (from, to) => change((s) => actions.connect(s, from, to, localNow(), newId)),
    disconnect: async (from, to) => change((s) => actions.disconnect(s, from, to)),
    removeStep: async (id) => change((s) => actions.removeStep(s, id)),
    skip: async (key) => change((s) => actions.skip(s, key)),

    canUndo: () => history.length > 0,
    undo: async () => {
      const previous = history.pop()
      if (previous) set(previous)
    },
    reset: async () => {
      change((s) => Object.assign(s, structuredClone(seed)))
    },
  }
}
