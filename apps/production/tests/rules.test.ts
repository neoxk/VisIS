import { beforeEach, describe, expect, it } from 'vitest'
import { createFakeApi } from '../src/data/fake'
import { PRODUCTS, ROUTE_ORDER, checkProduct, describe as describeLine, productOf, searchProducts, startSpec, writeSizes } from '../src/domain/catalogue'
import { seed } from '../src/data/seed'
import { isFinished, lineOf, orderTotal, sizesLeft, progressOf, delivered, stagesOf, taskText, tasks, titleAs, titleFor, type Task } from '../src/domain/rules'
import type { Kind } from '../src/domain/types'

const memory = () => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
}
let api: ReturnType<typeof createFakeApi>
beforeEach(() => { api = createFakeApi(memory(), seed) })

const sum = (t: Task) => Object.values(t.qty).reduce((a, b) => a + b, 0)
const of = (orderId: string) => tasks(api.getState()).filter((t) => t.orderIds.includes(orderId))
/** What can be done now, e.g. "finish 20" */
const now = (orderId: string) => of(orderId).filter((t) => !t.after).map((t) => `${t.kind} ${sum(t)}`).sort()
const later = (orderId: string) => of(orderId).filter((t) => t.after).map((t) => `${t.kind} ${sum(t)}`)
const find = (orderId: string, kind: Kind, ready = true) => of(orderId).find((t) => t.kind === kind && !t.after === ready)!
const step = (id: string) => api.getState().steps.find((s) => s.id === id)!
/** Do ready work of this kind. */
const work = (orderId: string, kind: Kind, n?: number) => {
  const t = find(orderId, kind)
  const qty = n ? { [Object.keys(t.qty)[0]]: n } : t.qty
  return t.stepId ? api.finishStep(t.stepId, qty, 'test')
    : api.logStep({ kind, title: titleFor(api.getState(), t), from: t.from, status: 'done', by: 'test', qty })
}
const ROUTE: Kind[] = ['dtf', 'press', 'pack', 'deliver', 'invoice']
const newOrder = async (...lines: [string, number][]) =>
  (await api.createOrder({ customer: 'Test', due: '2027-02-01', lines: lines.map(([title, qty]) => ({ title, qty, route: ROUTE })) })).id

describe('50 T-shirts: printed, 30 pressed, 20 shirts missing', () => {
  let o: string
  beforeEach(async () => {
    o = await newOrder(['T-shirts', 50])
    await work(o, 'dtf')
    await work(o, 'press', 30)
  })
  it('shows the 20 to press and the road after it', () => {
    expect(now(o)).toEqual(['press 20', 'pack 30'].sort())
    expect(later(o)).toEqual(['pack 20', 'deliver 50', 'invoice 50'])
  })
  it('ordering 20 shirts in between makes the pressing wait, and arriving frees it', async () => {
    const press = find(o, 'press')
    const shirts = await api.logStep({ kind: 'material', title: 'Shirts ordered', qty: press.qty, from: press.from, before: press.key, status: 'open', by: 'test' })
    expect(find(o, 'press')).toBeUndefined()
    expect(find(o, 'press', false)).toMatchObject({ from: [shirts.id], after: 'material' })
    expect(now(o)).toEqual(['material 20', 'pack 30'].sort())
    expect(later(o)).toEqual(['press 20', 'pack 20', 'deliver 50', 'invoice 50'])

    await api.finishStep(shirts.id, shirts.qty, 'test')
    expect(step(shirts.id).title).toBe('Shirts arrived')
    expect(now(o)).toEqual(['press 20', 'pack 30'].sort())
  })
  it('only 12 of the 20 arrive: 12 can be pressed, 8 still wait', async () => {
    const press = find(o, 'press')
    const shirts = await api.logStep({ kind: 'material', title: 'Shirts ordered', qty: press.qty, from: press.from, before: press.key, status: 'open', by: 'test' })
    await api.finishStep(shirts.id, { [Object.keys(press.qty)[0]]: 12 }, 'test')
    expect(now(o)).toEqual(['press 12', 'material 8', 'pack 30'].sort())
    expect(later(o)[0]).toBe('press 8')
  })
})

describe('changing the road ahead', () => {
  it('a step far ahead writes down what comes before it, and nothing else', async () => {
    const o = await newOrder(['Flyers', 100])
    const pack = find(o, 'pack', false)
    const added = await api.logStep({ kind: 'press', title: 'Folded', qty: pack.qty, from: pack.from, before: pack.key, status: 'planned', by: 'test' })
    expect(of(o).map((t) => `${t.kind} ${t.stepId ? 'written' : 'worked out'}`)).toEqual(
      ['dtf written', 'press written', 'press written', 'pack worked out', 'deliver worked out', 'invoice worked out'])
    expect(find(o, 'pack', false).from).toEqual([added.id])
    // It can be worked through from start to end.
    for (const kind of ['dtf', 'press', 'press', 'pack', 'deliver', 'invoice'] as Kind[]) await work(o, kind)
    expect(of(o)).toEqual([])
    expect(isFinished(api.getState(), o)).toBe(true)
  })
  it('a planned step can be split like any other', async () => {
    const o = await newOrder(['Flyers', 100])
    const pack = find(o, 'pack', false)
    await api.logStep({ kind: 'press', title: 'Folded', qty: pack.qty, from: pack.from, before: pack.key, status: 'planned', by: 'test' })
    await work(o, 'dtf', 60)
    expect(now(o)).toEqual(['dtf 40'].sort())
    await work(o, 'dtf')
    expect(now(o)).toEqual(['press 100'].sort())
  })
  it('work that isn’t needed can be left out', async () => {
    const o = await newOrder(['Posters', 10])
    await api.skip(find(o, 'press', false).key)
    await work(o, 'dtf')
    expect(now(o)).toEqual(['pack 10'].sort())
    // Another product still gets its finishing.
    await api.addLine(o, { title: 'Banner', qty: 1, route: ROUTE })
    expect(later(o)).toContain('press 1')
  })
  it('printing can be left out too', async () => {
    const o = await newOrder(['Blank shirts', 10])
    await api.skip(find(o, 'dtf').key)
    expect(now(o)).toEqual(['press 10'].sort())
  })
  it('an invoice sent early doesn’t come back at the end', async () => {
    const o = await newOrder(['Posters', 10])
    await work(o, 'dtf')
    const t = find(o, 'press')
    await api.logStep({ kind: 'invoice', title: 'Invoiced', qty: t.qty, from: t.from, status: 'done', by: 'test' })
    expect(of(o).map((x) => x.kind)).toEqual(['press', 'pack', 'deliver'])
  })
  it('a step added in the past goes in between as well', async () => {
    const x = await api.logStep({ kind: 'press', title: 'Dried', qty: { a2: 1 }, from: ['p3'], before: 'h1', status: 'done', by: 'test' })
    expect(step('h1').from).toEqual([x.id])
  })
})

describe('what is left to do', () => {
  it('shirts and prints are both needed to press', async () => {
    expect(now('1042')).toEqual(['press 20', 'invoice 31'].sort())
    expect(find('1042', 'press').from.sort()).toEqual(['m1', 'p2'])
    expect((await work('1042', 'press')).title).toBe('Pressed')
    expect(now('1042')).toEqual(['invoice 31', 'pack 20'].sort())
  })
  it('work waits for material that is on its way', () => {
    expect(now('1046')).toEqual(['cut 700', 'material 12', 'wide 12'].sort()) // cut together with 500 of another order
    expect(find('1046', 'mount', false).from).toContain('m2')
  })
  it('two products are packed, delivered and invoiced together', async () => {
    const o = await newOrder(['Mugs', 5], ['Flyers', 100])
    for (const kind of ['dtf', 'dtf', 'press', 'press', 'pack', 'deliver', 'invoice'] as Kind[]) await work(o, kind)
    expect(isFinished(api.getState(), o)).toBe(true)
  })
  it('scratched pieces are printed again and nothing is counted twice', async () => {
    const o = await newOrder(['Posters', 40])
    const print = await work(o, 'dtf')
    const line = Object.keys(print.qty)[0]
    await api.logStep({ kind: 'problem', title: 'Scratched', qty: { [line]: 3 }, from: [print.id], status: 'done', by: 'test' })
    expect(now(o)).toEqual(['press 37', 'dtf 3'].sort())
    await work(o, 'dtf')
    expect(now(o)).toEqual(['press 40'].sort())
  })
  it('a finished order has no work', () => {
    expect(of('1039')).toEqual([])
    expect(isFinished(api.getState(), '1039')).toBe(true)
  })
  it('says how far a product is, stage by stage', async () => {
    const far = (id: string) => stagesOf(api.getState(), lineOf(api.getState(), id)).map((g) => `${g.kind} ${g.done}/${g.total}`)
    expect(far('a1')).toEqual(['material 50/50', 'dtf 50/50', 'press 30/50', 'pack 30/50', 'deliver 30/50', 'invoice 0/50'])
    expect(far('d1')).toEqual(['material 0/18', 'dtf 0/18', 'press 0/18', 'pack 0/18', 'deliver 0/18', 'invoice 0/18'])
    expect(far('e1')).toEqual(['wide 40/40', 'pack 40/40', 'deliver 40/40', 'invoice 40/40'])
    // Pieces that have to be printed again count as not printed.
    const o = await newOrder(['Posters', 40])
    const print = await work(o, 'dtf')
    const line = Object.keys(print.qty)[0]
    await api.logStep({ kind: 'problem', title: 'Scratched', qty: { [line]: 3 }, from: [print.id], status: 'done', by: 'test' })
    expect(far(line)[0]).toBe('dtf 37/40')
  })
  it('counts what was delivered per product', () => {
    const s = api.getState()
    expect([delivered(s, lineOf(s, 'a1')), delivered(s, lineOf(s, 'a2'))]).toEqual([30, 1])
  })
})

describe('orders from the catalogue', () => {
  const line = (id: string, qty: number, values = {}) => {
    const p = productOf(PRODUCTS, id)!
    const all = { ...startSpec(p.fields), ...values }
    return { qty, unit: p.unit, product: id, spec: all, ...describeLine(p, all) }
  }
  const order = async (...lines: ReturnType<typeof line>[]) => (await api.createOrder({ customer: 'Test', due: '2027-02-01', lines })).id

  it('shirts that must be ordered can be ordered while the print is made, and are needed to press', async () => {
    const o = await order(line('clothing', 8, { item: 'Polo JN728', colour: 'rdeča', sizes: { XL: 8 } }))
    expect(now(o)).toEqual(['dtf 8', 'material 8'])
    await work(o, 'dtf')
    expect(find(o, 'press', false).after).toBe('material')
    const ordered = await api.logStep({ ...find(o, 'material'), title: titleFor(api.getState(), find(o, 'material'), 'open'), status: 'open', by: 'test' })
    expect(ordered).toMatchObject({ title: 'Polo JN728 ordered', supply: true })
    await api.finishStep(ordered.id, { [Object.keys(ordered.qty)[0]]: 5 }, 'test')
    expect(now(o)).toEqual(['material 3', 'press 5'])
  })
  it('DTF is counted in metres', async () => {
    const o = await order(line('dtf', 8.7, { job: '2209' }))
    const t = find(o, 'dtf')
    expect(taskText(api.getState(), t)).toBe('8.7 m to print')
    await work(o, 'dtf', 8.6)
    expect(now(o)).toEqual(['dtf 0.1', 'pack 8.6'])
    await work(o, 'dtf')
    expect(now(o)).toEqual(['pack 8.7'])
  })
  it('pieces stay whole', async () => {
    await expect(order(line('banner', 1.5))).rejects.toThrow('whole number')
  })
  it('every product can go from order to finished, with its first choices', async () => {
    for (const p of PRODUCTS) {
      const o = await order(line(p.id, 3))
      for (let i = 0; of(o).length; i++) {
        expect(i, p.id).toBeLessThan(15)
        const t = of(o).find((x) => !x.after)!
        await work(o, t.kind)
      }
      expect(isFinished(api.getState(), o), p.id).toBe(true)
      expect(progressOf(api.getState(), o)).toBe(1)
    }
  })
  it('every choice in the catalogue gives a route that ends with an invoice, in a sensible order', () => {
    for (const p of PRODUCTS)
      for (const f of p.fields)
        for (const option of f.type === 'yes' ? [true, false] : (f.options ?? ['x'])) {
          const { route, needs, title } = line(p.id, 1, { [f.id]: f.type === 'size' ? { w: 1, h: 2, unit: 'cm' } : f.type === 'sizes' ? { M: 1 } : f.type === 'group' ? [startSpec(f.fields!)] : option })
          expect(route.at(-1), `${p.id} ${option}`).toBe('invoice')
          const places = route.map((k) => ROUTE_ORDER.indexOf(k))
          expect(places, `${p.id} ${option}`).toEqual([...places].sort((a, b) => a - b))
          if (needs) expect(route, `${p.id} ${option}`).toContain(needs.before)
          expect(title.trim()).not.toBe('')
        }
  })
  it('a counter sale is finished straight away', async () => {
    const o = await api.createOrder({ customer: 'Counter', due: '2027-02-01', handedOver: true, lines: [line('stock', 2, { item: 'Trening majica' })] })
    expect(isFinished(api.getState(), o.id)).toBe(true)
    await api.undo()
    expect(api.getState().orders.some((x) => x.id === o.id)).toBe(false)
  })
  it('finds products by the words people use', () => {
    const first = (q: string) => searchProducts(PRODUCTS, q)[0]?.id
    expect([first('maj'), first('dtf'), first('transp'), first('nalep'), first('okno'), first('zaš'), first('zas')]).toEqual(
      ['clothing', 'dtf', 'banner', 'stickers', 'window', 'vehicle', 'vehicle'])
    expect(searchProducts(PRODUCTS, 'xyz')).toEqual([])
  })
  it('sizes read as text', () => {
    expect(writeSizes({ L: 3, M: 2, S: 0 })).toBe('2 M, 3 L')
  })
})

describe('what an order looks like', () => {
  const PRODUCT = productOf(PRODUCTS, 'clothing')!
  const shirts = (more = {}) => { const spec = { ...startSpec(PRODUCT.fields), item: 'Polo', source: 'In stock', sizes: { S: 10, M: 15, L: 15, XL: 10 }, ...more }; return { qty: 50, unit: 'pcs' as const, product: 'clothing', spec, ...describeLine(PRODUCT, spec) } }

  it('steps follow from the prints on it', () => {
    const route = (...methods: string[]) => shirts({ prints: methods.map((method) => ({ where: 'spredaj', method })) }).route
    expect(route('DTF')).toEqual(['dtf', 'press', 'pack', 'deliver', 'invoice'])
    expect(route('DTF', 'Vinyl')).toEqual(['dtf', 'cut', 'press', 'pack', 'deliver', 'invoice'])
    expect(route()).toEqual(['pack', 'deliver', 'invoice'])
    // Without printing, shirts are needed for packing
    expect(shirts({ prints: [], source: 'We order it' }).needs).toEqual({ title: 'Polo', before: 'pack' })
  })
  it('keeps track of sizes when they are said, and stays quiet when they are not', async () => {
    const o = (await api.createOrder({ customer: 'Test', due: '2027-02-01', lines: [shirts()] })).id
    const t = find(o, 'dtf')
    const l = Object.keys(t.qty)[0]
    const left = (n: number) => sizesLeft(api.getState(), lineOf(api.getState(), l), 'dtf', n)
    await api.logStep({ kind: 'dtf', title: 'DTF printed', from: t.from, status: 'done', by: 'test', qty: { [l]: 30 }, sizes: { [l]: { S: 10, M: 15, L: 5 } } })
    expect(left(20)).toEqual({ L: 10, XL: 10 })
    expect((await work(o, 'dtf')).sizes).toEqual({ [l]: { L: 10, XL: 10 } }) // the rest speaks for itself
    await work(o, 'press', 30)
    expect(sizesLeft(api.getState(), lineOf(api.getState(), l), 'press', 20)).toBeUndefined()
  })
  it('adds a new customer once', async () => {
    const before = api.getState().customers.length
    const a = await api.createOrder({ customer: 'Novi d.o.o.', due: '2027-02-01', lines: [shirts()] })
    const b = await api.createOrder({ customer: ' novi D.O.O. ', due: '2027-02-01', lines: [shirts()] })
    expect(b.customerId).toBe(a.customerId)
    expect(Number(b.number)).toBe(Number(a.number) + 1)
    expect(api.getState().customers.length).toBe(before + 1)
  })
  it('a cancelled order or product has no work left, and can be taken up again', async () => {
    const was = now('1042')
    await api.cancel('a1', 'Too expensive')
    expect(of('1042').some((t) => 'a1' in t.qty)).toBe(false)
    await api.cancel('1045', '')
    expect(of('1045')).toEqual([])
    expect(now('1046')).toContain('cut 200') // it was cut together with the cancelled order
    await api.cancel('a1')
    expect(now('1042')).toEqual(was)
  })
  it('adds up prices, discounts and VAT', async () => {
    const o = (await api.createOrder({ customer: 'Test', due: '2027-02-01', lines: [{ ...shirts(), price: 9.99, discount: 10, vat: 22 }, { ...shirts(), vat: 22 }] })).id
    const t = orderTotal(api.getState(), o)
    expect(t).toMatchObject({ net: 449.55, vat: 98.9, missing: 1 })
    expect(t.gross).toBeCloseTo(548.45)
  })
  it('changing a product leaves existing orders alone', async () => {
    const o = (await api.createOrder({ customer: 'Test', due: '2027-02-01', lines: [shirts()] })).id
    await api.saveProduct({ ...PRODUCT, steps: PRODUCT.steps.filter((x) => x.kind !== 'press'), materials: [] })
    expect(later(o)).toContain('press 50')
    expect(() => PRODUCTS.forEach(checkProduct)).not.toThrow()
    await expect(api.saveProduct({ ...PRODUCT, fields: [] })).rejects.toThrow('gone')
  })
})

describe('finishing started work', () => {
  it('part of it splits the step', async () => {
    expect(await api.finishStep('r2', { b1: 10 }, 'test')).toMatchObject({ title: 'Pressed', status: 'done', qty: { b1: 10 } })
    expect(step('r2')).toMatchObject({ status: 'open', qty: { b1: 14 } })
    expect(now('1045')).toContain('pack 10')
  })
  it('one order of a shared step can be finished on its own', async () => {
    await api.finishStep('s2', { c2: 200 }, 'test')
    expect(step('s2').qty).toEqual({ b2: 500 })
  })
  it('refuses zero, and changes nothing', async () => {
    const before = api.getState()
    await expect(api.finishStep('r2', { b1: 0 }, 'test')).rejects.toThrow()
    await expect(api.finishStep('r2', {}, 'test')).rejects.toThrow()
    expect(api.getState()).toBe(before)
  })
})

describe('connecting', () => {
  it('takes the product along, and can be cut again', async () => {
    const press = find('1042', 'pack', false)
    const pack = await api.connect('h1', press.key)
    expect(pack).toMatchObject({ kind: 'pack', status: 'planned', qty: { a1: 20, a2: 1 } })
    await api.disconnect('h1', pack.id)
    expect(step(pack.id).from).not.toContain('h1')
  })
  it('refuses circles and order lines', async () => {
    const before = api.getState()
    await expect(api.connect('k1', 'r1')).rejects.toThrow('already comes after')
    await expect(api.connect('r1', 'r1')).rejects.toThrow()
    await expect(api.connect('r1', 'a2')).rejects.toThrow('Everything starts there')
    expect(api.getState()).toBe(before)
  })
})

it('deleting a step reconnects its neighbours, and undo brings it back', async () => {
  await api.removeStep('r1')
  expect([...step('k1').from].sort()).toEqual(['h1', 'm1', 'p1'])
  await api.undo()
  expect(step('k1').from).toEqual(['r1', 'h1'])
  await expect(api.removeStep('a1')).rejects.toThrow('already done')
})
it('keeps changes after a reload', async () => {
  const storage = memory()
  await createFakeApi(storage, seed).removeStep('d2')
  expect(createFakeApi(storage, seed).getState().lines.some((l) => l.id === 'd2')).toBe(false)
})
it('words the same work for every state', () => {
  expect(titleAs('DTF printed', 'open')).toBe('DTF printing')
  expect(titleAs('Pressing', 'done')).toBe('Pressed')
  expect(titleAs('Forex 5 mm ordered', 'done')).toBe('Forex 5 mm arrived')
  expect(titleAs('Shirts to order', 'open')).toBe('Shirts ordered')
  expect(titleAs('Hemmed, eyelets', 'open')).toBe('Hemmed, eyelets')
  expect(taskText(api.getState(), find('1042', 'press'))).toBe('20 to press')
})
