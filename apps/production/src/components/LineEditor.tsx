import { useEffect, useRef, useState } from 'react'
import { ROUTE_ORDER, describe, productOf, searchProducts, startSpec } from '../domain/catalogue'
import { LABEL, lineTotal } from '../domain/rules'
import { useProduction } from '../data'
import type { NewLine } from '../data/api'
import type { Amounts, Kind, Line, Product, Spec } from '../domain/types'
import { money, numberOf } from './format'
import { SpecFields, sumOf } from './SpecFields'

/** One product while the order is being typed in. */
export interface Draft {
  key: number
  product: Product
  spec: Spec
  qty: string
  /** Only when it was changed by hand. */
  title?: string
  note: string
  price: string
  discount: string
  vat: string
  due: string
  leaveOut: Kind[]
  extra: Kind[]
}
let keys = 0
export const newDraft = (p: Product): Draft => ({
  key: ++keys, product: p, spec: startSpec(p.fields), qty: '', note: '', price: '', discount: '', vat: String(p.vat), due: '', leaveOut: [], extra: [],
})
/** Change a line, or order the same thing again. */
export function draftOf(products: Product[], l: Line): Draft {
  const p = productOf(products, l.product) ?? productOf(products, 'other')!
  const spec = l.spec ?? { ...startSpec(p.fields), item: l.title }
  const usual = describe(p, spec)
  const said = (n?: number) => (n === undefined ? '' : String(n).replace('.', ','))
  return {
    key: ++keys, product: p, spec, qty: said(l.qty), note: l.note, title: usual.title === l.title ? undefined : l.title,
    price: said(l.price), discount: said(l.discount), vat: said(l.vat ?? p.vat), due: l.due ?? '',
    leaveOut: usual.route.filter((k) => !l.route.includes(k)), extra: l.route.filter((k) => !usual.route.includes(k)),
  }
}

const sizeTotal = (d: Draft) => (d.product.fields.some((f) => f.type === 'sizes') ? sumOf(d.spec.sizes as Amounts | undefined) : 0)
export function lineOfDraft(d: Draft): NewLine {
  const p = d.product
  const made = describe(p, d.spec)
  const route = made.route.filter((k) => !d.leaveOut.includes(k))
  // Work added by hand goes where it usually happens
  for (const k of d.extra) if (!route.includes(k)) {
    const at = route.findIndex((x) => ROUTE_ORDER.indexOf(x) > ROUTE_ORDER.indexOf(k))
    route.splice(at < 0 ? route.length : at, 0, k)
  }
  return {
    ...made, title: d.title?.trim() || made.title, route, qty: sizeTotal(d) || numberOf(d.qty) || 0, unit: p.unit, note: d.note.trim(), product: p.id, spec: d.spec,
    price: numberOf(d.price), discount: numberOf(d.discount), vat: numberOf(d.vat) ?? p.vat, due: d.due || undefined,
    needs: made.needs && (route.includes(made.needs.before) ? made.needs : route.length ? { ...made.needs, before: route[0] } : undefined),
  }
}
export const isComplete = (d: Draft) => { const l = lineOfDraft(d); return l.qty > 0 && l.route.length > 0 }

export function LineEditor({ draft: d, open, focus = true, onOpen, onChange, onRemove }: { draft: Draft; open: boolean; focus?: boolean; onOpen?(): void; onChange(d: Draft): void; onRemove?(): void }) {
  const p = d.product
  const line = lineOfDraft(d)
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => { if (open && focus) first.current?.focus() }, [open])
  const sized = sizeTotal(d)
  const extra = (d.spec.extra as Spec[] | undefined) ?? []
  const setExtra = (rows: Spec[]) => onChange({ ...d, spec: { ...d.spec, extra: rows } })
  const total = lineTotal(line)
  const NUMBER = { inputMode: 'decimal', pattern: '\\d+([.,]\\d+)?', title: 'A number, such as 50 or 8,7' } as const

  if (!open)
    return (
      <div className="line-row">
        <button type="button" onClick={onOpen}>
          <b>{Number.isFinite(line.qty) && line.qty > 0 ? `${line.qty}${p.unit === 'pcs' ? '' : ` ${p.unit}`}` : '?'}</b>
          <span>{line.title}<small>{Object.entries(line.details ?? {}).map(([k, v]) => (v === 'Yes' ? k : v)).join(', ')}</small></span>
          <span className="quiet">{total !== undefined && money(total)}</span>
        </button>
        {onRemove && <button type="button" className="icon" onClick={onRemove} aria-label={`Remove ${line.title}`}>×</button>}
      </div>
    )
  return (
    <fieldset className="line-card">
      <legend>{p.name}</legend>
      {onRemove && <button type="button" className="icon" onClick={onRemove} aria-label={`Remove ${line.title}`}>×</button>}
      <div className="fields">
        <label className="qty">{p.unit === 'pcs' ? 'Pieces' : p.unit === 'h' ? 'Hours' : 'Metres'}
          <input ref={first} {...NUMBER} value={sized ? String(sized) : d.qty} readOnly={sized > 0} required
            onChange={(e) => onChange({ ...d, qty: e.target.value })} />
        </label>
        <SpecFields id={String(d.key)} fields={p.fields} spec={d.spec} onChange={(spec) => onChange({ ...d, spec })} />
        {extra.length > 0 && (
          <div className="field wide">Something else
            {extra.map((x, i) => (
              <div key={i} className="group-row">
                {(['name', 'value'] as const).map((k) => (
                  <label key={k}>{k === 'name' ? 'What' : 'Value'}<input value={String(x[k] ?? '')} maxLength={120} onChange={(e) => setExtra(extra.map((y, j) => (j === i ? { ...y, [k]: e.target.value } : y)))} /></label>
                ))}
                <button type="button" className="icon" aria-label="Remove" onClick={() => setExtra(extra.filter((_, j) => j !== i))}>×</button>
              </div>
            ))}
          </div>
        )}
        <div className="wide"><button type="button" className="text" onClick={() => setExtra([...extra, { name: '', value: '' }])}>Add something else about it</button></div>
        <label className="wide">Name on the order<input value={d.title ?? line.title} maxLength={80} onChange={(e) => onChange({ ...d, title: e.target.value })} /></label>
        <div className="wide prices">
          <label>Price per {p.unit === 'pcs' ? 'piece' : p.unit}, no VAT<input {...NUMBER} value={d.price} placeholder="Not known yet" onChange={(e) => onChange({ ...d, price: e.target.value })} /></label>
          <label>Discount %<input {...NUMBER} value={d.discount} onChange={(e) => onChange({ ...d, discount: e.target.value })} /></label>
          <label>VAT %<input {...NUMBER} value={d.vat} onChange={(e) => onChange({ ...d, vat: e.target.value })} /></label>
          <label>Own due date<input type="date" value={d.due} onChange={(e) => onChange({ ...d, due: e.target.value })} /></label>
          <output>{total !== undefined && line.qty > 0 ? money(total) : ''}</output>
        </div>
        <label className="wide">Note<input value={d.note} onChange={(e) => onChange({ ...d, note: e.target.value })} /></label>
      </div>
      <RouteEditor line={line} onLeaveOut={(k) => onChange(d.extra.includes(k) ? { ...d, extra: d.extra.filter((x) => x !== k) } : { ...d, leaveOut: [...d.leaveOut, k] })}
        onAdd={(k) => onChange(d.leaveOut.includes(k) ? { ...d, leaveOut: d.leaveOut.filter((x) => x !== k) } : { ...d, extra: [...d.extra, k] })} />
    </fieldset>
  )
}

function RouteEditor({ line, onLeaveOut, onAdd }: { line: NewLine; onLeaveOut(k: Kind): void; onAdd(k: Kind): void }) {
  return (
    <div className="route-edit">
      <span className="hint-text">Steps in the shop. Click one to leave it out.</span>
      <div>
        {line.needs && <span className="needs">{line.needs.title} to arrive before {LABEL[line.needs.before].toLowerCase()}</span>}
        <ol className="route">{line.route.map((k) => <li key={k}><button type="button" onClick={() => onLeaveOut(k)} title="Leave out">{LABEL[k]}</button></li>)}</ol>
        <select value="" aria-label="Add a step" onChange={(e) => onAdd(e.target.value as Kind)}>
          <option value="" disabled>Add a step</option>
          {ROUTE_ORDER.filter((k) => !line.route.includes(k)).map((k) => <option key={k} value={k}>{LABEL[k]}</option>)}
        </select>
      </div>
    </div>
  )
}

/** Type "maj", press Enter. */
export function ProductPicker({ onPick, autoFocus }: { onPick(p: Product): void; autoFocus?: boolean }) {
  const { products } = useProduction()
  const other = productOf(products, 'other') ?? products[0]
  const [query, setQuery] = useState('')
  const [at, setAt] = useState(0)
  const [active, setActive] = useState(false)
  const found = searchProducts(products, query)
  const pick = (p?: Product) => { if (p) { onPick(p); setQuery(''); setAt(0); setActive(false) } }
  return (
    <div className="picker" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setActive(false) }}>
      <input id="product" role="combobox" aria-expanded={active} aria-controls="products" aria-activedescendant={active && found[at] ? `p-${found[at].id}` : undefined} aria-label="Add a product" autoComplete="off" autoFocus={autoFocus}
        placeholder="Add a product: majice, dtf, transparent, nalepke" value={query} onFocus={() => setActive(true)} onClick={() => setActive(true)}
        onChange={(e) => { setQuery(e.target.value); setAt(0); setActive(true) }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setActive(true); setAt((at + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % Math.max(1, found.length)) }
          else if (e.key === 'Enter') { e.preventDefault(); pick(query.trim() || active ? (found[at] ?? other) : undefined) }
          else if (e.key === 'Escape') setActive(false)
        }} />
      {active && (
        <ul id="products" role="listbox">
          {found.map((p, i) => (
            <li key={p.id} id={`p-${p.id}`} role="option" aria-selected={i === at} onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setAt(i)} onClick={() => pick(p)}>
              {p.name}<small>{p.group}</small>
            </li>
          ))}
          {!found.length && <li role="option" aria-selected onMouseDown={(e) => e.preventDefault()} onClick={() => pick(other)}>Nothing like that. Add it as "Drugo"</li>}
        </ul>
      )}
    </div>
  )
}
