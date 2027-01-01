// What the shop sells, taken from a year of invoices. Names are as they appear there.
// These are the products to start with; the office changes them on the Products screen.
import type { Amounts, Condition, Dimensions, Field, Kind, Product, Spec, Value } from './types'

export const SIZES = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL']
const NONE = 'None'

const text = (id: string, label: string, hint = '', options?: string[], start?: string): Field => ({ id, label, type: 'text', ...(hint && { hint }), ...(options && { options }), ...(start && { start }) })
const choice = (id: string, label: string, ...options: string[]): Field => ({ id, label, type: 'choice', options })
const size = (start?: string): Field => ({ id: 'size', label: 'Size', type: 'size', ...(start && { start }) })
const item = (hint = 'Model or description', label = 'Item'): Field => text('item', label, hint)
const colour = text('colour', 'Colour')
const laminate = choice('laminate', 'Lamination', NONE, 'Matt', 'Gloss')
const ONE = '4/0 one side', BOTH = '4/4 both sides'
const sides = choice('sides', 'Print', ONE, BOTH)
const fitting = (start: 'yes' | 'no'): Field => ({ id: 'fit', label: 'We fit it at the customer', type: 'yes', start })
const paper = (...options: string[]) => text('paper', 'Paper', '', options)
const ORDER = 'We order it', STOCK = 'In stock', CUSTOMER = 'Customer brings it'
const source = (...options: string[]) => choice('source', 'Where it comes from', ...options)

const is = (field: string, ...values: string[]): Condition => ({ field, values })
const not = (field: string, ...values: string[]): Condition => ({ field, not: true, values })
type Steps = Product['steps']
/** 'cut', or ['cut', only when] */
const steps = (...all: (Kind | [Kind, Condition])[]): Steps => all.map((x) => (typeof x === 'string' ? { kind: x } : { kind: x[0], when: x[1] }))
const END: Kind[] = ['pack', 'deliver', 'invoice']
const FIT_OR_DELIVER: [Kind, Condition][] = [['pack', is('fit', 'no')], ['fit', is('fit', 'yes')], ['deliver', is('fit', 'no')]]
const laminated: [Kind, Condition] = ['laminate', not('laminate', NONE)]
const comesIn = (title: string, before: Kind): Product['materials'] => [
  { title, nameFrom: 'item', before, when: is('source', ORDER) },
  { title, nameFrom: 'item', before, when: is('source', CUSTOMER), fromCustomer: true },
]
const prints: Field = { id: 'prints', label: 'Prints', type: 'group', start: '1', fields: [
  text('where', 'Where', '', ['spredaj', 'zadaj', 'levi rokav', 'desni rokav'], 'spredaj'), choice('method', 'How', 'DTF', 'Vinyl'), text('width', 'Print size', '28 cm'),
] }

const product = (id: string, name: string, group: string, words: string, more: Partial<Product> & Pick<Product, 'fields' | 'steps'>): Product =>
  ({ id, name, group, words, unit: 'pcs', vat: 22, nameFrom: [], materials: [], ...more })

export const PRODUCTS: Product[] = [
  product('clothing', 'Oblačila s tiskom', 'Tekstil', 'majica majice pulover hoodie polo jakna brezrokavnik hlače dres trening shirts', {
    fields: [item('Majica Sols Imperial'), { ...colour, hint: 'črna' }, { id: 'sizes', label: 'Sizes', type: 'sizes' }, prints, source(ORDER, STOCK, CUSTOMER)],
    nameFrom: ['item', 'colour'], nameAlone: true,
    steps: steps(['dtf', is('prints.method', 'DTF')], ['cut', is('prints.method', 'Vinyl')], ['press', is('prints.method', 'DTF', 'Vinyl')], ...END), materials: comesIn('Oblačila', 'press') }),
  product('dtf', 'DTF tisk na meter', 'Tekstil', 'preslikač preslikači transfer film tisk dtf meter', {
    unit: 'm', fields: [text('job', 'Customer’s job number', '11182'), choice('film', 'Kind', 'Standard', 'Anti-migration, low temperature')],
    nameFrom: ['job'], steps: steps('dtf', ...END) }),
  product('textile-vinyl', 'Vinil za tekstil', 'Tekstil', 'zvezde zlata odsevni številka flex', {
    fields: [text('colour', 'Vinyl', '', ['zlata', 'odsevna', 'bela', 'črna']), size()], nameFrom: ['colour'], steps: steps('cut', ...END) }),
  product('accessories', 'Kape, šali in vrečke s tiskom', 'Tekstil', 'kapa šal vrečka bombažna nahrbtnik torba', {
    fields: [item('Kapa Atlantis Rapper'), colour, text('where', 'Print where'), source(ORDER, STOCK, CUSTOMER)],
    nameFrom: ['item', 'colour'], nameAlone: true, steps: steps('dtf', 'press', ...END), materials: comesIn('Izdelki', 'press') }),

  product('stickers', 'Nalepke s tiskom', 'Nalepke in folije', 'nalepka etikete label sticker', {
    fields: [size(), text('material', 'Material', '', ['Oracal 3551', 'Vinil', 'Prozorna folija', 'Zlata folija', 'Papir']), laminate, choice('cut', 'Cutting', 'Contour', 'Round', 'Straight', 'On sheets')],
    nameFrom: ['size'], steps: steps('wide', laminated, 'cut', ...END) }),
  product('cut-vinyl', 'Nalepke iz barvne folije', 'Nalepke in folije', 'razrez odsevna reflektivna zlata črna nalepka napis', {
    fields: [size(), text('material', 'Vinyl', '', ['Oracal 970', 'Oracal 5700 odsevna', 'Zlati vinil', 'Črna folija'])], nameFrom: ['size'], steps: steps('cut', ...END) }),
  product('vehicle', 'Polepitev vozila', 'Nalepke in folije', 'avto avta kombi wrap ford folija ppf zaščitna', {
    fields: [item('Renault Kangoo', 'Vehicle'), choice('kind', 'Kind', 'Printed film', 'Coloured film', 'PPF protection'), text('where', 'Where on the vehicle', 'vrata, zadaj'), laminate],
    nameFrom: ['item'], steps: steps(['prepare', not('kind', 'PPF protection')], ['wide', is('kind', 'Printed film')], laminated, 'cut', 'fit', 'invoice') }),
  product('window', 'Folija za steklo', 'Nalepke in folije', 'okno peskana one way vision izložba delovni čas nalepka steklo', {
    fields: [size(), choice('kind', 'Kind', 'Printed film', 'One way vision', 'Frosted film', 'Cut lettering'), fitting('yes')],
    nameFrom: ['kind', 'size'], steps: steps(['wide', is('kind', 'Printed film', 'One way vision')], 'cut', ...FIT_OR_DELIVER, 'invoice') }),

  product('banner', 'Transparent', 'Veliki format', 'banner cerada ponjava pvc mreža pasica', {
    fields: [size(), text('material', 'Material', '', ['PVC 510 g', 'PVC perforiran']), choice('hem', 'Edges', 'Hemmed', 'Welded', 'Not hemmed'), choice('eyelets', 'Eyelets', 'Every 50 cm', 'Corners', NONE), sides],
    nameFrom: ['size'], steps: steps('wide', ['hem', not('hem', 'Not hemmed')], ['eyelets', not('eyelets', NONE)], ...END) }),
  product('board', 'Tabla', 'Veliki format', 'forex alu dibond polyplak napis plošča stojnica', {
    fields: [size(), choice('material', 'Board', 'Forex 5 mm', 'Forex 3 mm', 'Forex 2 mm', 'Alu dibond 3 mm', 'Polyplak 5 mm'), laminate, sides, fitting('no')],
    nameFrom: ['size', 'material'], steps: steps('wide', laminated, 'mount', 'cut', ...FIT_OR_DELIVER, 'invoice') }),
  product('rollup', 'Roll-up', 'Veliki format', 'rollup stojalo', {
    fields: [size('85 × 200 cm'), choice('kind', 'Stand', 'Standard', 'Luxury', 'New print only'), sides], nameFrom: ['size'], steps: steps('wide', 'assemble', ...END) }),
  product('poster', 'Plakat', 'Veliki format', 'poster citylight blueback fotopapir', {
    fields: [text('size', 'Size', '', ['A2', 'B2', 'B1', 'A3', 'A1'], 'A2'), paper('Poster papir', 'Citylight 200 g', 'Blueback', 'Fotopapir')], nameFrom: ['size'], steps: steps('wide', 'cut', ...END) }),

  product('cards', 'Vizitke', 'Tiskovine', 'vizitka business cards', {
    fields: [size('85 × 55 mm'), paper('350 g premazni mat'), choice('sides', 'Print', BOTH, ONE), laminate], steps: steps('sheet', laminated, 'cut', ...END) }),
  product('flyer', 'Letak', 'Tiskovine', 'letaki zloženka zgibanka flyer cenik tiskovina voščila rezervacije', {
    fields: [text('size', 'Size', '', ['A5', 'A4', 'A3', 'A6', '2 × A5'], 'A5'), paper('115 g', '130 g premazni mat', '150 g premazni mat', '250 g premazni mat', '300 g premazni mat'), sides, laminate, choice('fold', 'Folding', NONE, 'Creased', 'Half fold', 'Z fold')],
    nameFrom: ['size'], steps: steps('sheet', laminated, 'cut', ['fold', not('fold', NONE)], ...END) }),
  product('passes', 'Akreditacije, kartice in zapestnice', 'Tiskovine', 'akreditacija zapestnica tyvek kartica bon etiketa luknja', {
    fields: [choice('kind', 'Kind', 'Akreditacije', 'Zapestnice', 'Kartice', 'Darilni boni', 'Etikete'), text('size', 'Size', 'A6'), paper('170 g', '300 g premazni mat', '350 g premazni mat', 'Tyvek'), laminate, { id: 'hole', label: 'With a hole', type: 'yes' }],
    nameFrom: ['kind', 'size'], nameAlone: true, steps: steps('sheet', laminated, 'cut', ...END) }),
  product('calendar', 'Koledar', 'Tiskovine', 'koledarji spirala dotisk', {
    fields: [choice('kind', 'Kind', 'Our own', 'Bought, with overprint'), item('7 listni, spirala z obešalom', 'Model or pages')], nameFrom: ['item'],
    steps: steps(['prepare', is('kind', 'Our own')], ['sheet', is('kind', 'Our own')], ['item', not('kind', 'Our own')], ['cut', is('kind', 'Our own')], ['assemble', is('kind', 'Our own')], ...END),
    materials: [{ title: 'Koledarji', before: 'item', when: not('kind', 'Our own') }] }),

  product('trophy', 'Pokali in medalje', 'Darila in gravura', 'pokal medalja krožnik nagrada', {
    fields: [item('Pokal E0612, zlat'), choice('method', 'Marking', 'Engraving and sticker', 'Engraving', 'Printed sticker'), source(ORDER, STOCK)], nameFrom: ['item'], nameAlone: true,
    steps: steps(['wide', not('method', 'Engraving')], ['engrave', not('method', 'Printed sticker')], 'assemble', ...END), materials: comesIn('Pokali', 'assemble').slice(0, 1) }),
  product('engraving', 'Graviranje', 'Darila in gravura', 'gravura kulica svinčnik obesek les deska pribor laser', {
    fields: [item('Kulica Pear'), colour, source(ORDER, STOCK, CUSTOMER)], nameFrom: ['item', 'colour'], nameAlone: true, steps: steps('engrave', ...END), materials: comesIn('Izdelki', 'engrave') }),
  product('promo', 'Promocijski izdelki s tiskom', 'Darila in gravura', 'skodelica svinčnik bidon ovratni trak preproga zastavica steklenica darilo papirnata vrečka', {
    fields: [item('Ovratni trak s karabinom'), colour, choice('method', 'Who prints it', 'We do', 'The supplier'), source(ORDER, STOCK, CUSTOMER)], nameFrom: ['item', 'colour'], nameAlone: true,
    steps: steps(['item', is('method', 'We do')], ...END), materials: comesIn('Izdelki', 'item') }),

  product('stock', 'Blago iz zaloge', 'Blago in storitve', 'roho trening majica šal navijaška shop zaloga', {
    fields: [item('Trening majica ROHO'), { id: 'sizes', label: 'Sizes', type: 'sizes' }], nameFrom: ['item'], nameAlone: true, steps: steps(...END) }),
  product('design', 'Grafično oblikovanje', 'Blago in storitve', 'priprava prilagoditev grafike design', {
    unit: 'h', fields: [item('', 'What for')], nameFrom: ['item'], steps: steps('prepare', 'invoice') }),
  product('fitting', 'Montaža in odstranjevanje', 'Blago in storitve', 'odstranitev folije lepljenje polepitev montaža', {
    fields: [item('', 'What'), text('where', 'Where')], nameFrom: ['item'], nameAlone: true, steps: steps('fit', 'invoice') }),
  product('fee', 'Doplačilo', 'Blago in storitve', 'nujno hitro strošek priprave dostava poštnina fee', {
    fields: [text('item', 'What for', 'Nujno naročilo')], nameFrom: ['item'], nameAlone: true, steps: steps('invoice') }),
  product('other', 'Drugo', 'Blago in storitve', 'po meri izdelek other', {
    fields: [item('', 'What'), text('size', 'Size'), text('material', 'Material')], nameFrom: ['item'], nameAlone: true, steps: steps('make', ...END) }),
]
/** Work that can be added to any product's route by hand, in the order it would happen. */
export const ROUTE_ORDER: Kind[] = ['prepare', 'dtf', 'wide', 'sheet', 'item', 'engrave', 'laminate', 'mount', 'cut', 'fold', 'hem', 'eyelets', 'press', 'assemble', 'make', 'pack', 'fit', 'deliver', 'invoice']

export const productOf = (products: Product[], id?: string) => products.find((p) => p.id === id)

const parseSize = (t = ''): Dimensions | undefined => {
  const m = t.match(/([\d.]+) × ([\d.]+) (mm|cm)/)
  return m ? { w: Number(m[1]), h: Number(m[2]), unit: m[3] as 'mm' | 'cm' } : undefined
}
export function startSpec(fields: Field[]): Spec {
  const out: Spec = {}
  for (const f of fields) {
    const v: Value | undefined = f.type === 'choice' ? f.start ?? f.options?.[0] ?? ''
      : f.type === 'yes' ? f.start === 'yes'
      : f.type === 'size' ? parseSize(f.start)
      : f.type === 'sizes' ? {}
      : f.type === 'group' ? Array.from({ length: Number(f.start ?? 0) }, () => startSpec(f.fields ?? []))
      : f.type === 'number' ? (f.start ? Number(f.start) : undefined) : f.start
    if (v !== undefined) out[f.id] = v
  }
  return out
}

export const writeSizes = (sizes: Amounts) =>
  Object.entries(sizes).filter(([, n]) => n > 0).sort(([a], [b]) => SIZES.indexOf(a) - SIZES.indexOf(b)).map(([s, n]) => `${n} ${s}`).join(', ')
/** One field in words; empty when there is nothing to say. */
export function wordsOf(f: Field, v?: Value): string {
  if (v === undefined || v === '' || v === NONE) return ''
  if (f.type === 'yes') return v ? 'Yes' : ''
  if (f.type === 'size') { const d = v as Dimensions; return d.w || d.h ? `${d.w || '?'} × ${d.h || '?'} ${d.unit}` : '' }
  if (f.type === 'sizes') return writeSizes(v as Amounts)
  if (f.type === 'group') return (v as Spec[]).map((row) => (f.fields ?? []).map((g) => wordsOf(g, row[g.id])).filter(Boolean).join(' ')).filter(Boolean).join(', ')
  return String(v).trim()
}

export function applies(when: Condition | undefined, spec: Spec): boolean {
  if (!when) return true
  const [id, inner] = when.field.split('.')
  const v = spec[id]
  const found = (Array.isArray(v) ? v.map((row) => row[inner]) : [v]).filter((x) => x !== undefined && x !== '').map((x) => (typeof x === 'boolean' ? (x ? 'yes' : 'no') : String(x)))
  return when.not ? found.length > 0 && !found.some((x) => when.values.includes(x)) : found.some((x) => when.values.includes(x))
}

/** Everything an order line gets from its product. */
export function describe(p: Product, spec: Spec) {
  const say = (id: string) => { const f = p.fields.find((x) => x.id === id); return f ? wordsOf(f, spec[id]) : '' }
  const parts = p.nameFrom.map(say).filter(Boolean)
  const title = p.nameAlone && say(p.nameFrom[0]) ? parts.join(', ') : [p.name, ...parts].join(' ')
  const details: Record<string, string> = {}
  for (const f of p.fields) { const t = wordsOf(f, spec[f.id]); if (t) details[f.label] = t }
  for (const x of (spec.extra as Spec[] | undefined) ?? []) if (x.name && x.value) details[String(x.name)] = String(x.value)
  const route = p.steps.filter((x) => applies(x.when, spec)).map((x) => x.kind)
  const m = p.materials.find((x) => applies(x.when, spec))
  // Not printed after all? Then it is needed at whatever comes next.
  const at = m ? p.steps.findIndex((x) => x.kind === m.before) : -1
  const before = m && (p.steps.slice(Math.max(0, at)).find((x) => route.includes(x.kind))?.kind ?? route[0])
  const needs = m && before ? { title: `${(m.nameFrom && say(m.nameFrom)) || m.title}${m.fromCustomer ? ' from customer' : ''}`, before } : undefined
  return { title, details, route, needs }
}

const plain = (t: string) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
/** Every typed word has to start a word of the name or its other words; accents don't matter. */
export function searchProducts(products: Product[], query: string): Product[] {
  const typed = plain(query).split(/\s+/).filter(Boolean)
  const hits = (t: string) => typed.every((q) => plain(t).split(/[\s,-]+/).some((w) => w.startsWith(q)))
  return products.filter((p) => !p.hidden && hits(`${p.name} ${p.words} ${p.group}`)).sort((a, b) => Number(hits(b.name)) - Number(hits(a.name)))
}

/** Everything a condition can look at, entries of groups included. */
export const conditionFields = (p: Product): { id: string; label: string; field: Field }[] => p.fields.flatMap((f) =>
  f.type === 'group' ? (f.fields ?? []).map((g) => ({ id: `${f.id}.${g.id}`, label: `${f.label}: ${g.label}`, field: g })) : f.type === 'size' || f.type === 'sizes' ? [] : [{ id: f.id, label: f.label, field: f }])

/** Throws when an order line couldn't be made from it. */
export function checkProduct(p: Product) {
  if (!p.name.trim()) throw new Error('A product needs a name.')
  const fields = p.fields.flatMap((f) => [f, ...(f.fields ?? [])])
  if (fields.some((f) => !f.label.trim())) throw new Error('Give every field a name.')
  const empty = fields.find((f) => f.type === 'choice' && !f.options?.length)
  if (empty) throw new Error(`${empty.label} needs choices.`)
  if (!p.steps.some((x) => !x.when)) throw new Error('At least one step has to apply always.')
  if (new Set(p.steps.map((x) => x.kind)).size < p.steps.length) throw new Error('Every kind of step can be in there only once.')
  const known = conditionFields(p)
  for (const { when } of [...p.steps, ...p.materials]) {
    if (!when) continue
    const at = known.find((k) => k.id === when.field)
    if (!at) throw new Error('A step or material depends on a field that is gone.')
    if (!when.values.length) throw new Error(`Say which answer to "${at.label}" the step or material depends on.`)
    const gone = at.field.type === 'choice' && when.values.find((v) => !at.field.options!.includes(v))
    if (gone) throw new Error(`A step or material depends on "${gone}", which is no longer a choice of ${at.label}.`)
  }
  if (p.materials.some((m) => !m.title.trim())) throw new Error('Give the material a name.')
  if (p.materials.some((m) => !p.steps.some((x) => x.kind === m.before))) throw new Error('A material has to be needed at one of the product’s own steps.')
}
