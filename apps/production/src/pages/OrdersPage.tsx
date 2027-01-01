import { useMemo, useState, type KeyboardEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { HOW, contactText, dueText, money } from '../components/format'
import { useProduction } from '../data'
import { LABEL, count, isFinished, linesOf, orderTotal, progressOf, stagesOf, stepText, taskText, tasks as allTasks, type Task } from '../domain/rules'
import { KINDS, type Kind, type Line, type Order, type State } from '../domain/types'

interface Row extends Order { lines: Line[]; finished: boolean; progress: number; days: number; now: { text: string; open: boolean }[] }

const isOpen = (r: Row) => !r.finished && !r.cancelled
const SHOW: { id: string; label: string; has(r: Row): boolean }[] = [
  { id: 'open', label: 'Open', has: (r) => isOpen(r) },
  { id: 'late', label: 'Late', has: (r) => isOpen(r) && r.days < 0 },
  { id: 'week', label: 'Due in 7 days', has: (r) => isOpen(r) && r.days >= 0 && r.days <= 7 },
  { id: 'finished', label: 'Finished', has: (r) => r.finished && !r.cancelled },
  { id: 'cancelled', label: 'Cancelled', has: (r) => !!r.cancelled },
]

type Column = 'number' | 'customer' | 'progress' | 'due'
const compare = (a: Row, b: Row, by: Column) =>
  by === 'progress' ? a.progress - b.progress : a[by].localeCompare(b[by], 'sl', { numeric: true })

/** Every order in a table; the selected one is worked out further below it. */
export function OrdersPage() {
  const state = useProduction()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [sort, setSort] = useState<{ by: Column; down: boolean }>({ by: 'due', down: false })
  const tasks = useMemo(() => allTasks(state), [state])
  const all = useMemo(() => state.orders.map((o): Row => ({
    ...o,
    lines: linesOf(state, o.id),
    finished: isFinished(state, o.id, tasks),
    progress: progressOf(state, o.id, tasks),
    days: dueText(o.due).days,
    now: tasks.filter((t) => !t.after && t.orderIds.includes(o.id)).map((t) => {
      const step = state.steps.find((s) => s.id === t.stepId)
      return { text: step ? stepText(state, step, o.id) : taskText(state, t, o.id), open: step?.status === 'open' }
    }),
  })), [state, tasks])

  const query = (params.get('q') ?? '').trim().toLowerCase()
  const show = SHOW.find((s) => s.id === params.get('show')) ?? SHOW[0]
  const rows = all
    // Searching looks through all orders, finished ones too.
    .filter((o) => (query ? [o.number, o.customer, o.name, o.reference, ...o.lines.map((l) => l.title)].join(' ').toLowerCase().includes(query) : show.has(o)))
    .sort((a, b) => (sort.down ? -1 : 1) * compare(a, b, sort.by) || a.due.localeCompare(b.due))
  const selected = rows.find((r) => r.id === params.get('order')) ?? rows[0]

  const set = (key: string, value: string) => setParams((p) => { p.set(key, value); return p }, { replace: true })
  const filter = (id: string) => setParams((p) => { p.set('show', id); p.delete('q'); return p }, { replace: true })
  const keys = (e: KeyboardEvent<HTMLTableRowElement>, i: number) => {
    if (e.target !== e.currentTarget) return
    if (e.key === 'Enter') return navigate(`/orders/${rows[i].id}`)
    const to = i + (e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0)
    if (to === i || !rows[to]) return
    e.preventDefault()
    set('order', rows[to].id)
    ;(e.currentTarget.parentElement!.children[to] as HTMLElement).focus()
  }
  const head = (by: Column, label: string) => (
    <th scope="col" className={`col-${by}`} aria-sort={sort.by === by ? (sort.down ? 'descending' : 'ascending') : undefined}>
      <button onClick={() => setSort({ by, down: sort.by === by && !sort.down })}>{label}</button>
    </th>
  )

  return (
    <main className="orders">
      <div className="bar">
        <h1>Orders</h1>
        <div className="filters" role="group" aria-label="Which orders">
          {SHOW.map((s) => (
            <button key={s.id} aria-pressed={!query && s === show} onClick={() => filter(s.id)}>{s.label}<b>{all.filter(s.has).length}</b></button>
          ))}
        </div>
        {query && <span className="quiet">{rows.length} found for "{params.get('q')}"</span>}
      </div>
      <div className="table-area">
        <table className="grid">
          <thead>
            <tr>{head('number', 'Order')}{head('customer', 'Customer')}<th scope="col">Products</th><th scope="col">Now</th>{head('progress', 'Progress')}{head('due', 'Due')}<th scope="col" className="col-days" /></tr>
          </thead>
          <tbody>
            {rows.map((o, i) => {
              const [when, left] = splitDue(o.due)
              const products = o.lines.filter((l) => !l.cancelled).map((l) => `${count(l.qty, l)} ${l.title}`).join(', ')
              return (
                <tr key={o.id} tabIndex={o === selected ? 0 : -1} aria-selected={o === selected} onKeyDown={(e) => keys(e, i)}
                  onClick={() => set('order', o.id)} onDoubleClick={() => navigate(`/orders/${o.id}`)}>
                  <td><Link to={`/orders/${o.id}`} tabIndex={-1}>{o.number}</Link></td>
                  <td title={o.customer}><b>{o.customer}</b>{o.name && ` ${o.name}`}</td>
                  <td title={products}>{products}</td>
                  <td title={o.now.map((n) => n.text).join(', ')}>
                    {o.cancelled ? <span className="quiet">Cancelled</span> : o.finished ? <span className="now done">Finished</span> : o.now.map((n, j) => <span key={j} className={`now${n.open ? ' open' : ''}`}>{n.text}</span>)}
                  </td>
                  <td><Progress part={o.progress} /></td>
                  <td>{when}</td>
                  <td className={!isOpen(o) ? 'quiet' : o.days < 0 ? 'late' : ''}>{isOpen(o) ? left : ''}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {!rows.length && <p className="empty">{query ? `No order matches "${params.get('q')}".` : show.id === 'open' ? 'No open orders. Add one with New order.' : 'No orders here.'}</p>}
      </div>
      {selected && <Details state={state} order={selected} tasks={tasks} />}
    </main>
  )
}

/** "Wed, 30 Dec" and "1 day late" */
function splitDue(due: string) {
  const { text } = dueText(due)
  const at = text.lastIndexOf(', ')
  return [text.slice(0, at), text.slice(at + 2)]
}

function Progress({ part }: { part: number }) {
  const percent = Math.round(100 * part)
  return <span className="progress"><i><i style={{ width: `${percent}%` }} /></i>{percent}%</span>
}

/** One order: who it is for, and how much of each product is through each kind of work. */
function Details({ state, order: o, tasks }: { state: State; order: Row; tasks: Task[] }) {
  const stages = new Map(o.lines.map((l) => [l.id, stagesOf(state, l, tasks)]))
  const kinds = KINDS.filter((k) => [...stages.values()].some((g) => g.some((x) => x.kind === k)))
  const total = orderTotal(state, o.id)
  const facts = [
    ['Due', o.finished ? splitDue(o.due)[0] : dueText(o.due).text], ['Contact', contactText(o.contact)], ['Delivery', o.delivery && HOW[o.delivery]], ['Address', o.address], ['Their number', o.reference], ['Looked after by', o.responsible], ['Without VAT', total.net ? money(total.net) : ''], ['Note', o.note],
  ].filter(([, v]) => v)
  return (
    <section className="details" aria-label={`Order ${o.number}`}>
      <div className="bar">
        <h2>{o.number} {o.customer}{o.name && `, ${o.name}`}</h2>
        <span className="gap" />
        <Link className="button" to={`/orders/new?again=${o.id}`}>Order again</Link>
        <Link className="button" to={`/orders/${o.id}/add`}>Add a product</Link>
        <Link className="button primary" to={`/orders/${o.id}`}>Open order</Link>
      </div>
      <dl className="facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <div className="stages">
        <table className="grid">
          <thead><tr><th scope="col">Product</th><th scope="col" className="number">Amount</th>{kinds.map((k) => <th key={k} scope="col" className="stage">{LABEL[k]}</th>)}</tr></thead>
          <tbody>
            {o.lines.map((l) => (
              <tr key={l.id}>
                <th scope="row">{l.title}</th>
                <td className="number">{count(l.qty, l)}</td>
                {kinds.map((k) => {
                  const g = stages.get(l.id)!.find((x) => x.kind === k)
                  if (!g) return <td key={k} className="stage none" aria-label="Not needed" />
                  const at = stageState(state, tasks, l, k, g.done === g.total)
                  return <td key={k} className={`stage ${at}`}><span title={MEANS[at]}>{at === 'done' ? 'Done' : `${count(g.done)} / ${count(g.total)}`}</span></td>
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="key">{(['done', 'open', 'ready', 'waiting'] as const).map((k) => <span key={k} className={k}>{MEANS[k]}</span>)}</p>
    </section>
  )
}

const MEANS = { done: 'Done', open: 'In progress', ready: 'Can be done now', waiting: 'Waiting for earlier work' }
function stageState(s: State, tasks: Task[], line: Line, kind: Kind, done: boolean): keyof typeof MEANS {
  if (done) return 'done'
  const mine = tasks.filter((t) => t.kind === kind && line.id in t.qty)
  if (mine.some((t) => s.steps.find((x) => x.id === t.stepId)?.status === 'open')) return 'open'
  return mine.some((t) => !t.after) ? 'ready' : 'waiting'
}
