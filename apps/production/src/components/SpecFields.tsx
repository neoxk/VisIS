import { SIZES, startSpec } from '../domain/catalogue'
import type { Amounts, Dimensions, Field, Spec, Value } from '../domain/types'

/** The part of an order line that its product decides. */
export function SpecFields({ id, fields, spec, onChange }: { id: string; fields: Field[]; spec: Spec; onChange(s: Spec): void }) {
  const set = (field: string, v: Value | undefined) => {
    const next = { ...spec }
    if (v === undefined) delete next[field]
    else next[field] = v
    onChange(next)
  }
  return fields.map((f) => <FieldInput key={f.id} id={`${id}-${f.id}`} field={f} value={spec[f.id]} onChange={(v) => set(f.id, v)} />)
}

const num = (t: string) => (t === '' ? undefined : Number(t))

function FieldInput({ id, field: f, value, onChange }: { id: string; field: Field; value?: Value; onChange(v: Value | undefined): void }) {
  if (f.type === 'yes')
    return <label className="yes"><input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />{f.label}</label>
  if (f.type === 'choice') {
    const options = f.options ?? []
    return (
      <label>{f.label}
        <select value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
          {!options.includes(String(value ?? '')) && <option>{String(value ?? '')}</option>}
          {options.map((o) => <option key={o}>{o}</option>)}
        </select>
      </label>
    )
  }
  if (f.type === 'size') {
    const d = (value as Dimensions | undefined) ?? { w: 0, h: 0, unit: 'cm' }
    const side = (k: 'w' | 'h', label: string) => (
      <input type="number" min={0} step="any" required={f.required} aria-label={`${f.label}, ${label}`} value={d[k] || ''} onChange={(e) => onChange({ ...d, [k]: num(e.target.value) ?? 0 })} />
    )
    return (
      <div className="field" role="group" aria-label={f.label}>{f.label}
        <div className="dimensions">{side('w', 'width')}<span>×</span>{side('h', 'height')}
          <select aria-label={`${f.label}, unit`} value={d.unit} onChange={(e) => onChange({ ...d, unit: e.target.value as Dimensions['unit'] })}><option>cm</option><option>mm</option></select>
        </div>
      </div>
    )
  }
  if (f.type === 'sizes') return <div className="field wide">{f.label}<SizeInputs value={(value as Amounts | undefined) ?? {}} onChange={onChange} /></div>
  if (f.type === 'group') {
    const rows = (value as Spec[] | undefined) ?? []
    return (
      <div className="field wide" role="group" aria-label={f.label}>{f.label}
        {rows.map((row, i) => (
          <div key={i} className="group-row">
            <SpecFields id={`${id}-${i}`} fields={f.fields ?? []} spec={row} onChange={(r) => onChange(rows.map((x, j) => (j === i ? r : x)))} />
            <button type="button" className="icon" aria-label={`Remove ${f.label.toLowerCase()} ${i + 1}`} onClick={() => onChange(rows.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
        <button type="button" className="add" onClick={() => onChange([...rows, startSpec(f.fields ?? [])])}>Add</button>
      </div>
    )
  }
  return (
    <label>{f.label}
      {f.type === 'number'
        ? <input type="number" step="any" required={f.required} value={value === undefined ? '' : String(value)} placeholder={f.hint} onChange={(e) => onChange(num(e.target.value))} />
        : <input value={String(value ?? '')} required={f.required} placeholder={f.hint} maxLength={120} list={f.options && id} onChange={(e) => onChange(e.target.value)} />}
      {f.type === 'text' && f.options && <datalist id={id}>{f.options.map((o) => <option key={o} value={o} />)}</datalist>}
    </label>
  )
}

export function SizeInputs({ value, only, onChange }: { value: Amounts; only?: string[]; onChange(v: Amounts): void }) {
  return (
    <div className="sizes">
      {(only ?? SIZES).map((s) => (
        <label key={s}>{s}<input inputMode="numeric" value={value[s] || ''} onChange={(e) => {
          const { [s]: _, ...rest } = value
          const n = Number(e.target.value.replace(/\D/g, ''))
          onChange(n ? { ...rest, [s]: n } : rest)
        }} /></label>
      ))}
    </div>
  )
}
export const sumOf = (a: Amounts = {}) => Object.values(a).reduce((x, y) => x + y, 0)
