import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { useRun } from '../components/feedback'
import { LineEditor, newDraft } from '../components/LineEditor'
import { api, useProduction } from '../data'
import { ROUTE_ORDER, conditionFields } from '../domain/catalogue'
import { LABEL } from '../domain/rules'
import type { Condition, Field, Kind, Product, Unit } from '../domain/types'

const TYPES: Record<Field['type'], string> = { text: 'Text', number: 'Number', choice: 'Choice', yes: 'Yes or no', size: 'Width × height', sizes: 'Clothing sizes', group: 'Repeated' }
const EMPTY: Product = { id: '', name: '', group: '', unit: 'pcs', vat: 22, words: '', fields: [], nameFrom: [], steps: (['make', 'pack', 'deliver', 'invoice'] as Kind[]).map((kind) => ({ kind })), materials: [] }

export function ProductsPage() {
  const { products } = useProduction()
  const run = useRun()
  const [params, setParams] = useSearchParams()
  const id = params.get('id')
  const product = id === 'new' ? EMPTY : (products.find((p) => p.id === id) ?? products[0])
  return (
    <main className="split">
      <nav aria-label="Products">
        <div className="bar"><h1>Products</h1><button onClick={() => setParams({ id: 'new' })}>New</button></div>
        {[...new Set(products.map((p) => p.group))].map((g) => (
          <section key={g} style={{ margin: 0 }}>
            <h2>{g || 'No group'}</h2>
            {products.filter((p) => p.group === g).map((p) => <button key={p.id} className="item" aria-current={p === product || undefined} onClick={() => setParams({ id: p.id })}>{p.name}{p.hidden && <small>No longer sold</small>}</button>)}
          </section>
        ))}
        <h2>Sample data</h2>
        <p className="hint-text">Everything is kept in this browser only. Starting over removes your orders, customers and product changes.</p>
        <button onClick={() => run(() => api.reset(), () => ({ text: 'Back to the samples' }))}>Start over</button>
      </nav>
      <ProductForm key={product.id} product={product} onSaved={(p) => setParams({ id: p.id })} />
    </main>
  )
}

const swap = <T,>(a: T[], i: number, j: number) => { const b = [...a]; [b[i], b[j]] = [b[j], b[i]]; return b }
const with_ = <T,>(a: T[], i: number, v: T) => a.map((x, j) => (j === i ? v : x))
const newField = (): Field => ({ id: `f${Date.now().toString(36)}`, label: '', type: 'text' })

function ProductForm({ product, onSaved }: { product: Product; onSaved(p: Product): void }) {
  const run = useRun()
  const [p, setP] = useState(product)
  const { products } = useProduction()
  const groups = [...new Set(products.map((x) => x.group))]
  const set = (change: Partial<Product>) => setP({ ...p, ...change })
  /** A removed field takes what depended on it along. */
  const setFields = (fields: Field[]) => {
    const next = { ...p, fields }
    const known = new Set(conditionFields(next).map((x) => x.id))
    const keep = <T extends { when?: Condition }>(x: T): T => (x.when && !known.has(x.when.field) ? { ...x, when: undefined } : x)
    setP({ ...next, nameFrom: p.nameFrom.filter((f) => fields.some((x) => x.id === f)), steps: p.steps.map(keep), materials: p.materials.map(keep) })
  }
  async function submit(e: FormEvent) {
    e.preventDefault()
    const saved = await run(() => api.saveProduct({ ...p, name: p.name.trim(), group: p.group.trim() }), (x) => ({ text: `${x.name} saved. New orders use it from now on.` }))
    if (saved) onSaved(saved)
  }
  return (
    <div className="sheet products">
      <h1>{product.name || 'New product'}</h1>
      <form className="new-order" onSubmit={submit}>
        <section className="fields">
          <label className="half">Name<input id="product-name" value={p.name} required onChange={(e) => set({ name: e.target.value })} /></label>
          <label className="half">Group<input list="groups" value={p.group} onChange={(e) => set({ group: e.target.value })} /><datalist id="groups">{groups.map((g) => <option key={g} value={g} />)}</datalist></label>
          <label>Counted in<select value={p.unit} onChange={(e) => set({ unit: e.target.value as Unit })}>{(['pcs', 'm', 'm²', 'h'] as const).map((u) => <option key={u}>{u}</option>)}</select></label>
          <label>VAT %<input type="number" min={0} step="any" required value={p.vat} onChange={(e) => set({ vat: Number(e.target.value) })} /></label>
          <label>Also found as<input value={p.words} placeholder="majica dres polo" onChange={(e) => set({ words: e.target.value })} /></label>
        </section>

        <section>
          <h3>What to ask on the order</h3>
          <FieldRows fields={p.fields} onChange={setFields} />
          {p.fields.length > 0 && (
            <div className="field" style={{ marginTop: 16 }}>Name on the order is made from
              <div className="chips">
                {p.fields.filter((f) => f.label).map((f) => (
                  <label key={f.id}><input type="checkbox" checked={p.nameFrom.includes(f.id)} onChange={(e) => set({ nameFrom: e.target.checked ? [...p.nameFrom, f.id] : p.nameFrom.filter((x) => x !== f.id) })} /><span>{f.label}</span></label>
                ))}
              </div>
              <label className="yes"><input type="checkbox" checked={!!p.nameAlone} onChange={(e) => set({ nameAlone: e.target.checked })} />Leave “{p.name}” out of it</label>
            </div>
          )}
        </section>

        <section>
          <h3>Steps in the shop</h3>
          {p.steps.map((x, i) => (
            <div key={i} className="edit-row step-row">
              <label>Step<select value={x.kind} onChange={(e) => set({ steps: with_(p.steps, i, { ...x, kind: e.target.value as Kind }) })}>{ROUTE_ORDER.map((k) => <option key={k} value={k}>{LABEL[k]}</option>)}</select></label>
              <When product={p} value={x.when} onChange={(when) => set({ steps: with_(p.steps, i, { ...x, when }) })} />
              <Moves at={i} of={p.steps.length} onMove={(j) => set({ steps: swap(p.steps, i, j) })} onRemove={() => set({ steps: p.steps.filter((_, j) => j !== i) })} />
            </div>
          ))}
          <button type="button" onClick={() => set({ steps: [...p.steps, { kind: ROUTE_ORDER.find((k) => !p.steps.some((x) => x.kind === k)) ?? 'make' }] })}>Add a step</button>
        </section>

        <section>
          <h3>Material to get first</h3>
          {p.materials.length > 1 && <p className="hint-text">The first one that applies counts.</p>}
          {p.materials.map((m, i) => {
            const put = (c: Partial<typeof m>) => set({ materials: with_(p.materials, i, { ...m, ...c }) })
            return (
              <div key={i}>
                <div className="edit-row field-row">
                  <label>What<input value={m.title} required onChange={(e) => put({ title: e.target.value })} /></label>
                  <label>Needed at<select value={m.before} onChange={(e) => put({ before: e.target.value as Kind })}>
                    {!p.steps.some((x) => x.kind === m.before) && <option value={m.before}>{LABEL[m.before]}</option>}
                    {p.steps.map((x) => <option key={x.kind} value={x.kind}>{LABEL[x.kind]}</option>)}</select></label>
                  <label>Named after<select value={m.nameFrom ?? ''} onChange={(e) => put({ nameFrom: e.target.value || undefined })}><option value="">{m.title}</option>{p.fields.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select></label>
                  <label className="yes"><input type="checkbox" checked={!!m.fromCustomer} onChange={(e) => put({ fromCustomer: e.target.checked })} />Customer brings it</label>
                </div>
                <div className="edit-row step-row inner" style={{ borderTop: 0, paddingTop: 0 }}>
                  <When product={p} value={m.when} onChange={(when) => put({ when })} />
                  <Moves at={i} of={p.materials.length} onMove={(j) => set({ materials: swap(p.materials, i, j) })} onRemove={() => set({ materials: p.materials.filter((_, j) => j !== i) })} />
                </div>
              </div>
            )
          })}
          <button type="button" onClick={() => set({ materials: [...p.materials, { title: 'Material', before: p.steps[0]?.kind ?? 'make' }] })}>Add a material</button>
        </section>
        {product.id && <label className="yes"><input type="checkbox" checked={!!p.hidden} onChange={(e) => set({ hidden: e.target.checked })} />No longer sold: don’t offer it for new orders</label>}
        <div className="row"><button className="primary">Save product</button></div>
      </form>
      <Preview product={p} />
    </div>
  )
}

/** The form as it will look on an order, to try out. */
function Preview({ product }: { product: Product }) {
  const fresh = useMemo(() => newDraft(product), [product])
  const [draft, setDraft] = useState(fresh)
  const shown = draft.product === product ? draft : fresh
  return (
    <section className="new-order" style={{ gap: 0 }}>
      <h3>Try it</h3>
      <p className="hint-text">This is how it looks on an order. Nothing here is saved.</p>
      <form onSubmit={(e) => e.preventDefault()}><LineEditor draft={shown} open focus={false} onChange={setDraft} /></form>
    </section>
  )
}

function FieldRows({ fields, inner, onChange }: { fields: Field[]; inner?: boolean; onChange(f: Field[]): void }) {
  return <>
    {fields.map((f, i) => {
      const put = (c: Partial<Field>) => onChange(with_(fields, i, { ...f, ...c }))
      return (
        <div key={f.id}>
          <div className={`edit-row field-row${inner ? ' inner' : ''}`}>
            <label>Name<input value={f.label} required onChange={(e) => put({ label: e.target.value })} /></label>
            <label>Kind<select value={f.type} onChange={(e) => put({ type: e.target.value as Field['type'], start: undefined, ...(e.target.value === 'group' && { fields: f.fields ?? [newField()] }) })}>
              {Object.entries(TYPES).filter(([t]) => !inner || (t !== 'group' && t !== 'sizes')).map(([t, label]) => <option key={t} value={t}>{label}</option>)}</select></label>
            {f.type === 'choice' || f.type === 'text' ? <Options label={f.type === 'choice' ? 'Choices, one per line' : 'Suggestions, one per line'} value={f.options ?? []} onChange={(options) => put({ options: options.length ? options : undefined, ...(f.type === 'choice' && f.start && !options.includes(f.start) && { start: undefined }) })} /> : <span />}
            {f.type === 'choice' ? <label>Starts as<select value={f.start ?? ''} onChange={(e) => put({ start: e.target.value || undefined })}><option value="">The first one</option>{f.options?.map((o) => <option key={o}>{o}</option>)}</select></label>
              : f.type === 'yes' ? <label>Starts as<select value={f.start ?? 'no'} onChange={(e) => put({ start: e.target.value })}><option value="no">No</option><option value="yes">Yes</option></select></label>
              : f.type === 'text' || f.type === 'number' ? <label>Starts as<input type={f.type === 'number' ? 'number' : 'text'} step="any" value={f.start ?? ''} onChange={(e) => put({ start: e.target.value || undefined })} /></label> : <span />}
            {['text', 'number', 'size'].includes(f.type) ? <label className="yes"><input type="checkbox" checked={!!f.required} onChange={(e) => put({ required: e.target.checked })} />Required</label> : <span />}
            <Moves at={i} of={fields.length} onMove={(j) => onChange(swap(fields, i, j))} onRemove={() => onChange(fields.filter((_, j) => j !== i))} />
          </div>
          {f.type === 'group' && <FieldRows inner fields={f.fields ?? []} onChange={(x) => put({ fields: x })} />}
        </div>
      )
    })}
    <button type="button" style={inner ? { marginLeft: 28, marginBottom: 12 } : undefined} onClick={() => onChange([...fields, newField()])}>{inner ? 'Add a field to each' : 'Add a field'}</button>
  </>
}

function Options({ label, value, onChange }: { label: string; value: string[]; onChange(v: string[]): void }) {
  const [text, setText] = useState(value.join('\n')) // keeps the empty line while typing the next one
  return <label>{label}<textarea rows={Math.min(5, Math.max(2, text.split('\n').length))} value={text} onChange={(e) => { setText(e.target.value); onChange([...new Set(e.target.value.split('\n').map((x) => x.trim()).filter(Boolean))]) }} /></label>
}

function When({ product, value: w, onChange }: { product: Product; value?: Condition; onChange(w?: Condition): void }) {
  const fields = conditionFields(product)
  const at = fields.find((f) => f.id === w?.field)
  let values: ReactNode = null
  if (w && at) {
    const options = at.field.type === 'yes' ? ['yes', 'no'] : at.field.options
    values = options && (at.field.type === 'choice' || at.field.type === 'yes') ? (
      <div className="field"><div className="chips">
        {[...new Set([...options, ...w.values])].map((o) => <label key={o}><input type="checkbox" checked={w.values.includes(o)} onChange={(e) => onChange({ ...w, values: e.target.checked ? [...w.values, o] : w.values.filter((x) => x !== o) })} /><span>{o}</span></label>)}
      </div></div>
    ) : <Options key={w.field} label="Any of, one per line" value={w.values} onChange={(v) => onChange({ ...w, values: v })} />
  }
  return <>
    <label>When<select value={w?.field ?? ''} onChange={(e) => onChange(e.target.value ? { field: e.target.value, values: [] } : undefined)}>
      <option value="">Always</option>{fields.map((f) => <option key={f.id} value={f.id}>{f.label || 'Field without a name'}</option>)}</select></label>
    {w ? <label>&nbsp;<select aria-label="Is or is not" value={w.not ? 'not' : 'is'} onChange={(e) => onChange({ ...w, not: e.target.value === 'not' || undefined })}><option value="is">is</option><option value="not">is not</option></select></label> : <span />}
    {values ?? <span />}
  </>
}

const Moves = ({ at, of, onMove, onRemove }: { at: number; of: number; onMove(to: number): void; onRemove(): void }) => (
  <div className="moves">
    <button type="button" className="icon" disabled={at === 0} onClick={() => onMove(at - 1)} aria-label="Move up">↑</button>
    <button type="button" className="icon" disabled={at === of - 1} onClick={() => onMove(at + 1)} aria-label="Move down">↓</button>
    <button type="button" className="icon" onClick={onRemove} aria-label="Remove">×</button>
  </div>
)
