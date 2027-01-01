import type { Finish, NewStep } from '../domain/actions'
import type { Amounts, Customer, Line, Order, Product, State, Step } from '../domain/types'

export type { NewStep }
export type NewLine = Pick<Line, 'title' | 'qty' | 'route'> & Partial<Pick<Line, 'unit' | 'note' | 'product' | 'spec' | 'details' | 'needs' | 'price' | 'discount' | 'vat' | 'due'>>
/** A customer that isn't known yet is added by its name. */
export type OrderFields = Omit<Order, 'id' | 'number' | 'customerId' | 'received' | 'cancelled'>
export type NewOrder = OrderFields & {
  lines: NewLine[]
  /** Sold over the counter: everything has already happened. */
  handedOver?: boolean
}

/**
 * Everything the screens can ask for. This is the contract a real backend has to fulfil:
 * replace the implementation in data/index.ts and no screen changes.
 */
export interface ProductionApi {
  /** Current state; the same object until something changes. */
  getState(): State
  subscribe(onChange: () => void): () => void

  createOrder(order: NewOrder): Promise<Order>
  addLine(orderId: string, line: NewLine): Promise<Line>
  editLine(id: string, change: Partial<NewLine>): Promise<Line>
  editOrder(id: string, fields: OrderFields): Promise<Order>
  /** An order or an order line. Nothing is deleted; without a reason it is taken up again. */
  cancel(id: string, reason?: string): Promise<void>
  /** Adds it, or replaces the one with the same id. */
  saveCustomer(customer: Customer): Promise<Customer>
  saveProduct(product: Product): Promise<Product>

  /** Something happened, has started, or is planned. */
  logStep(step: NewStep): Promise<Step>
  /** Start planned work. */
  startStep(id: string): Promise<Step>
  /** Finish started or planned work. Smaller amounts split it: the rest stays. Returns the finished step. */
  finishStep(id: string, qty: Amounts, by: string, more?: Finish): Promise<Step>
  editStep(id: string, change: Partial<Pick<Step, 'kind' | 'title' | 'qty' | 'note' | 'status' | 'facts' | 'who' | 'plannedFor'>>): Promise<Step>
  /** `to` also follows `from`. Refuses connections that would run in a circle. */
  connect(from: string, to: string): Promise<Step>
  disconnect(from: string, to: string): Promise<Step>
  /** A step (what followed it is reconnected to what came before) or an untouched order line. */
  removeStep(id: string): Promise<void>
  /** Future work that this product doesn't need. */
  skip(taskKey: string): Promise<void>

  canUndo(): boolean
  undo(): Promise<void>
  reset(): Promise<void>
}
