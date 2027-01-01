import { contents, lineOf, taskText, type Task } from '../domain/rules'
import type { Amounts, Kind, State } from '../domain/types'

/** What is typed, per order line. */
export type Typed = Record<string, string>
export const typed = (qty: Amounts): Typed => Object.fromEntries(Object.entries(qty).map(([l, n]) => [l, String(n)]))
/** Empty or zero means: not this product. */
export const amounts = (t: Typed): Amounts => Object.fromEntries(Object.entries(t).map(([l, v]) => [l, Number(v)]).filter(([, n]) => n))

const customer = (s: State, lineId: string) => s.orders.find((o) => o.id === lineOf(s, lineId).orderId)?.customer

export function AmountFields({ state, orderId, value, onChange }: { state: State; orderId: string; value: Typed; onChange(v: Typed): void }) {
  return (
    <div className="amounts">
      {Object.keys(value).map((l) => {
        const line = lineOf(state, l)
        return (
          <label key={l}>
            <input type="number" min={0} step="any" value={value[l]} onFocus={(e) => e.target.select()} onChange={(e) => onChange({ ...value, [l]: e.target.value })} />
            <span>{line.title}{line.orderId !== orderId && <small>{customer(state, l)}</small>}</span>
          </label>
        )
      })}
    </div>
  )
}

/** The same work waiting in other places. */
export const sameWork = (tasks: Task[], kind: Kind, own?: string) =>
  tasks.filter((t) => t.kind === kind && !t.stepId && !t.after && t.key !== own)

export function Together({ state, options, picked, onChange }: { state: State; options: Task[]; picked: Task[]; onChange(p: Task[]): void }) {
  if (!options.length) return null
  return (
    <fieldset>
      <legend>Do together with</legend>
      {options.map((t) => {
        const on = picked.some((p) => p.key === t.key)
        return (
          <label key={t.key} className="check">
            <input type="checkbox" checked={on} onChange={() => onChange(on ? picked.filter((p) => p.key !== t.key) : [...picked, t])} />
            <span>{contents(state, t.qty)}<small>{customer(state, Object.keys(t.qty)[0])}, {taskText(state, t).toLowerCase()}</small></span>
          </label>
        )
      })}
    </fieldset>
  )
}
