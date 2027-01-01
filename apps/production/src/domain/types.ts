/**
 * Kinds of work. Every product takes its own route through some of these.
 * material and problem aren't on a route: they happen next to it.
 */
export const KINDS = [
  'prepare', 'material', 'dtf', 'wide', 'sheet', 'item', 'engrave', 'laminate', 'mount', 'cut', 'fold', 'hem', 'eyelets', 'press', 'assemble', 'make',
  'pack', 'fit', 'deliver', 'invoice', 'problem',
] as const
export type Kind = (typeof KINDS)[number]

/** Amounts per order line, so "30 shirts + banner" stays 30 shirts and one banner. */
export type Amounts = Record<string, number>
export type Unit = 'pcs' | 'm' | 'm²' | 'h'

/**
 * What an order line looks like depends on its product, so it is a document (jsonb later), not columns.
 * The product's fields say what is in it; `extra` holds free name and value pairs.
 */
export interface Spec { [field: string]: Value }
export type Value = string | number | boolean | Dimensions | Amounts | Spec[]
export interface Dimensions { w: number; h: number; unit: 'mm' | 'cm' }

export interface Field {
  id: string
  label: string
  /** size: width × height. sizes: a number per clothing size. group: several of the same, e.g. prints. */
  type: 'text' | 'number' | 'choice' | 'yes' | 'size' | 'sizes' | 'group'
  /** The choices, or suggestions for a text. */
  options?: string[]
  start?: string
  hint?: string
  required?: boolean
  /** What each entry of a group has. */
  fields?: Field[]
}
/** "prints.method" looks at every entry of a group; one that fits is enough. */
export interface Condition { field: string; not?: boolean; values: string[] }
export interface Product {
  id: string
  name: string
  group: string
  unit: Unit
  /** Percent. */
  vat: number
  /** Other words people use for it. */
  words: string
  fields: Field[]
  /** Fields that make up the name of the order line. */
  nameFrom: string[]
  /** The fields say enough: leave the product's own name out. */
  nameAlone?: boolean
  steps: { kind: Kind; when?: Condition }[]
  /** What has to come in first. The first one that applies counts. */
  materials: { title: string; nameFrom?: string; fromCustomer?: boolean; before: Kind; when?: Condition }[]
  hidden?: boolean
}

export interface Contact { name?: string; phone?: string; email?: string }
export interface Customer {
  id: string
  kind: 'company' | 'person'
  name: string
  short?: string
  tax?: string
  vatPayer?: boolean
  address?: string
  deliveryAddresses?: string[]
  contacts: Contact[]
  invoiceEmail?: string
  /** Days. */
  term?: number
  delivery?: Delivery
  note?: string
  hidden?: boolean
}

export interface Cancelled { at: string; reason: string }
export type Delivery = 'pickup' | 'post' | 'us'
export type Channel = 'counter' | 'email' | 'phone' | 'web'
export interface Order {
  id: string
  /** What people say and search for. */
  number: string
  customerId: string
  /** Its name when the order was made. */
  customer: string
  name?: string
  contact?: Contact
  /** The customer's own order number. */
  reference?: string
  received: string
  source?: Channel
  responsible?: string
  /** YYYY-MM-DD */
  due: string
  /** HH:mm */
  dueTime?: string
  /** It can't move, e.g. for an event. */
  fixed?: boolean
  delivery?: Delivery
  address?: string
  note?: string
  cancelled?: Cancelled
}

/** Something a customer ordered: where the graph starts. */
export interface Line {
  id: string
  orderId: string
  title: string
  qty: number
  unit?: Unit
  note: string
  at: string
  product?: string
  spec?: Spec
  /** The spec in words, as it read when it was saved, so later product changes leave old orders readable. */
  details?: Record<string, string>
  /** The work it needs, in order. Written down per line, so later catalogue changes leave old orders alone. */
  route: Kind[]
  /** Something has to come in first, e.g. shirts before pressing. */
  needs?: { title: string; before: Kind }
  /** Per unit, without VAT. Empty: not known yet. */
  price?: number
  /** Percent. */
  discount?: number
  vat?: number
  /** Only when it differs from the order's. */
  due?: string
  cancelled?: Cancelled
}

/** planned: written down for later. open: started, or waiting for a supplier. */
export type Status = 'planned' | 'open' | 'done'

/** One blob. It can cover lines of several orders, e.g. one roll printed for two customers. */
export interface Step {
  id: string
  kind: Kind
  title: string
  qty: Amounts
  /** Steps this one follows. For a line that none of them covers, it follows the line itself. */
  from: string[]
  status: Status
  /** Which sizes, per line, if somebody said. */
  sizes?: Record<string, Amounts>
  /** Local time, YYYY-MM-DDTHH:mm: when it was finished, or else started or written down. */
  at: string
  started?: string
  /** YYYY-MM-DD */
  plannedFor?: string
  /** Name of the colleague, if given. */
  who?: string
  note: string
  /** Free extra details: machine, file, supplier... */
  facts: Record<string, string>
  /** The screen or service that created it. */
  by: string
  /** Gets something ready next to the work itself, e.g. shirts while the print runs. */
  supply?: boolean
  /** What follows, per line, when it isn't simply the rest of the route. */
  next?: Record<string, Kind>
}

export interface State {
  customers: Customer[]
  products: Product[]
  orders: Order[]
  lines: Line[]
  steps: Step[]
}
