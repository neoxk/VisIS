// Made-up orders. The customers don't exist.
import { PRODUCTS, describe, productOf, startSpec } from '../domain/catalogue'
import type { Line, Spec, State, Step } from '../domain/types'

/** As if it was entered on the order form. */
function line(id: string, orderId: string, product: string, qty: number, at: string, values: Spec, more: Partial<Line> = {}): Line {
  const p = productOf(PRODUCTS, product)!
  const spec = { ...startSpec(p.fields), ...values }
  return { id, orderId, qty, at, note: '', unit: p.unit, vat: p.vat, product, spec, ...describe(p, spec), ...more }
}
const step = (id: string, kind: Step['kind'], title: string, qty: Step['qty'], from: string[], at: string, by: string,
  facts: Step['facts'] = {}, note = '', status: Step['status'] = 'done'): Step =>
  ({ id, kind, title, qty, from, status, at, note, facts, by })

export const seed: State = {
  products: PRODUCTS,
  customers: [
    { id: 'c1', kind: 'company', name: 'Studio Breza', contacts: [] },
    { id: 'c2', kind: 'company', name: 'Gasilsko društvo Podgora', contacts: [] },
    { id: 'c3', kind: 'company', name: 'Kavarna Lipa', contacts: [] },
    { id: 'c4', kind: 'company', name: 'Planinska koča Vrh', contacts: [] },
    { id: 'c5', kind: 'company', name: 'Tekstil Javor', contacts: [] },
    { id: 'c6', kind: 'company', name: 'Športni klub Val', contacts: [] },
  ],
  orders: [
    { id: '1039', number: '1039', customerId: 'c1', customer: 'Studio Breza', received: '2026-12-15T10:05', due: '2026-12-23' },
    { id: '1042', number: '1042', customerId: 'c2', customer: 'Gasilsko društvo Podgora', received: '2026-12-17T09:12', due: '2026-12-30', delivery: 'pickup' },
    { id: '1045', number: '1045', customerId: 'c3', customer: 'Kavarna Lipa', received: '2026-12-18T11:40', due: '2027-01-05' },
    { id: '1046', number: '1046', customerId: 'c4', customer: 'Planinska koča Vrh', received: '2026-12-21T08:55', due: '2027-01-08' },
    { id: '1047', number: '1047', customerId: 'c5', customer: 'Tekstil Javor', received: '2026-12-28T10:15', due: '2026-12-30', delivery: 'post', address: 'Tekstil Javor, Primer 1, 1000 Ljubljana', reference: 'DTF december' },
    { id: '1048', number: '1048', customerId: 'c6', customer: 'Športni klub Val', received: '2026-12-28T08:20', due: '2027-01-12' },
  ],
  lines: [
    line('a1', '1042', 'clothing', 50, '2026-12-17T09:12', { item: 'Majice', colour: 'črne', sizes: { S: 10, M: 15, L: 15, XL: 10 }, prints: [{ where: 'spredaj', method: 'DTF' }, { where: 'zadaj', method: 'DTF' }] }),
    line('a2', '1042', 'banner', 1, '2026-12-17T09:12', { size: { w: 300, h: 100, unit: 'cm' } }, { price: 54 }),
    line('b1', '1045', 'clothing', 24, '2026-12-18T11:40', { item: 'Hoodie', colour: 'peščen', sizes: { S: 4, M: 8, L: 8, XL: 4 }, prints: [{ where: 'spredaj', method: 'DTF' }] }),
    line('b2', '1045', 'stickers', 500, '2026-12-18T11:40', { size: { w: 60, h: 60, unit: 'mm' }, material: 'Vinil', cut: 'Round' }),
    line('c1', '1046', 'board', 12, '2026-12-21T08:55', { size: { w: 40, h: 30, unit: 'cm' } }, { needs: { title: 'Forex 5 mm', before: 'mount' } }),
    line('c2', '1046', 'stickers', 200, '2026-12-21T08:55', { size: { w: 80, h: 50, unit: 'mm' }, material: 'Vinil' }),
    line('f1', '1047', 'dtf', 8.7, '2026-12-28T10:15', { job: '2207' }),
    line('f2', '1047', 'dtf', 3.25, '2026-12-28T10:15', { job: '2208' }),
    line('d1', '1048', 'clothing', 18, '2026-12-28T08:20', { item: 'Dresi', colour: 'modri', sizes: { M: 6, L: 8, XL: 4 }, prints: [{ where: 'spredaj', method: 'DTF' }, { where: 'zadaj', method: 'DTF' }, { where: 'rokav', method: 'DTF' }] }, { note: 'Imena in številke 1 do 18.' }),
    line('d2', '1048', 'rollup', 2, '2026-12-28T08:20', {}),
    line('e1', '1039', 'poster', 40, '2026-12-15T10:05', { size: 'B2' }, { route: ['wide', 'pack', 'deliver', 'invoice'] }),
  ],
  steps: [
    { ...step('m1', 'material', 'Textiles arrived', { a1: 50, b1: 24 }, [], '2026-12-21T10:30', 'Goods received', { Supplier: 'Textile supplier' }, 'One delivery for both orders.'), supply: true },
    step('p1', 'dtf', 'DTF printed', { a1: 30, b1: 24 }, [], '2026-12-22T13:15', 'Hotfolder', { Machine: 'DTF printer', File: 'dtf_roll_22-12.pdf' }, 'Ran out of film after 30 shirts.'),
    step('p2', 'dtf', 'DTF printed', { a1: 20 }, [], '2026-12-28T08:45', 'Hotfolder', { Machine: 'DTF printer', File: 'dtf_1042_rest.pdf' }),
    step('r1', 'press', 'Pressed', { a1: 30 }, ['p1', 'm1'], '2026-12-23T09:50', 'Order graph'),
    step('p3', 'wide', 'Banner printed', { a2: 1 }, [], '2026-12-21T14:20', 'Hotfolder', { Machine: 'Large format', File: 'banner_3x1.pdf' }),
    step('h1', 'hem', 'Hemmed, eyelets', { a2: 1 }, ['p3'], '2026-12-22T09:05', 'Order graph'),
    step('k1', 'pack', 'Packed, box 1', { a1: 30, a2: 1 }, ['r1', 'h1'], '2026-12-23T11:10', 'Order graph', { Box: '1' }),
    step('l1', 'deliver', 'Picked up', { a1: 30, a2: 1 }, ['k1'], '2026-12-23T15:30', 'Order graph', {}, 'They come back for the other 20.'),
    step('r2', 'press', 'Pressing', { b1: 24 }, ['p1', 'm1'], '2026-12-28T09:00', 'Order graph', {}, '', 'open'),
    step('s1', 'wide', 'Stickers printed', { b2: 500, c2: 200 }, [], '2026-12-23T12:00', 'Hotfolder', { Machine: 'Large format', File: 'stickers_sheet.pdf' }, 'Same vinyl, so both orders went on one roll.'),
    step('s2', 'cut', 'Contour cutting', { b2: 500, c2: 200 }, ['s1'], '2026-12-28T09:10', 'Order graph', { Machine: 'Cutter' }, '', 'open'),
    { ...step('m2', 'material', 'Forex 5 mm ordered', { c1: 12 }, [], '2026-12-22T08:30', 'Purchasing', { Supplier: 'Board supplier', Expected: '30 Dec' }, '', 'open'), supply: true },
    step('g1', 'dtf', 'DTF printed', { f1: 8.7 }, [], '2026-12-29T08:30', 'Work', { Machine: 'DTF printer' }),
    step('e2', 'wide', 'Posters printed', { e1: 40 }, [], '2026-12-17T10:00', 'Hotfolder', { Machine: 'Large format', File: 'poster_b2.pdf' }),
    step('e3', 'problem', 'Scratched', { e1: 3 }, ['e2'], '2026-12-17T11:20', 'Order graph', {}, 'Scratched on the cutting table.'),
    step('e4', 'wide', 'Reprinted', { e1: 3 }, ['e3'], '2026-12-18T08:15', 'Hotfolder'),
    step('e5', 'pack', 'Packed in tubes', { e1: 40 }, ['e2', 'e4'], '2026-12-18T10:40', 'Order graph'),
    step('e6', 'deliver', 'Sent by courier', { e1: 40 }, ['e5'], '2026-12-18T14:00', 'Order graph'),
    step('e7', 'invoice', 'Invoiced', { e1: 40 }, ['e6'], '2026-12-19T09:00', 'Invoicing'),
  ],
}
