import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useRun } from '../components/feedback'
import { dayTime, dueText } from '../components/format'
import { myName } from '../components/me'
import { SizeInputs, sumOf } from '../components/SpecFields'
import { api, useProduction } from '../data'
import { LABEL, contents, count, dueOf, lineOf, ordersOf, sizesLeft, tasks as allTasks, titleFor, type Task } from '../domain/rules'
import { KINDS, type Amounts, type Kind, type State, type Status } from '../domain/types'

const WORK = KINDS.filter((k) => k !== 'problem')

/** What is waiting at one place in the shop, most urgent first. Everything ticked off here shows up in the order's graph. */
export function WorkPage() {
  const state = useProduction()
  const run = useRun()
  const [params, setParams] = useSearchParams()
  const [picked, setPicked] = useState<string[]>([])
  const tasks = useMemo(() => allTasks(state), [state])
  const ready = (k: Kind) => tasks.filter((t) => t.kind === k && !t.after)
  const at = WORK.find((k) => k === params.get('at')) ?? WORK.find((k) => ready(k).length) ?? 'dtf'
  const now = ready(at)
  const later = tasks.filter((t) => t.kind === at && t.after)
  const together = now.filter((t) => !t.stepId && picked.includes(t.key))
  const words = at === 'material' ? { open: 'Ordered', done: 'Arrived' } : { open: 'Start', done: 'Done' }

  async function record(ts: Task[], qty: Amounts, status: Extract<Status, 'open' | 'done'>, sizes?: Record<string, Amounts>) {
    const t = ts[0]
    const done = await run(
      () => t.stepId ? (status === 'open' ? api.startStep(t.stepId) : api.finishStep(t.stepId, qty, 'Work', { who: myName(), sizes }))
        : api.logStep({ kind: at, title: titleFor(state, t, status), qty, from: [...new Set(ts.flatMap((x) => x.from))], status, by: 'Work', who: myName(), sizes }),
      (s) => ({ text: `${s.title}: ${contents(state, s.qty)}` }),
    )
    if (done) setPicked([])
  }

  return (
    <main className="work">
      <nav aria-label="Kinds of work">
        {WORK.filter((k) => k === at || tasks.some((t) => t.kind === k)).map((k) => (
          <button key={k} aria-current={k === at || undefined} onClick={() => { setPicked([]); setParams({ at: k }, { replace: true }) }}>{LABEL[k]}<b>{ready(k).length || ''}</b></button>
        ))}
      </nav>
      <div className="queue">
        <h1>{LABEL[at]}</h1>
        {together.length > 1 && (
          <div className="together-bar">
            <span>{together.length} jobs at once: {contents(state, Object.assign({}, ...together.map((t) => t.qty)))}</span>
            <button onClick={() => record(together, Object.assign({}, ...together.map((t) => t.qty)), 'open')}>{words.open}</button>
            <button className="primary" onClick={() => record(together, Object.assign({}, ...together.map((t) => t.qty)), 'done')}>{words.done}</button>
          </div>
        )}
        {now.map((t) => (
          <Job key={t.key + JSON.stringify(t.qty)} state={state} task={t} words={words} picked={picked.includes(t.key)}
            onPick={!t.stepId && now.filter((x) => !x.stepId).length > 1 ? () => setPicked((p) => (p.includes(t.key) ? p.filter((k) => k !== t.key) : [...p, t.key])) : undefined}
            onRecord={(qty, status, sizes) => record([t], qty, status, sizes)} />
        ))}
        {!now.length && <p className="nothing">Nothing to do here right now.</p>}
        {later.length > 0 && (
          <section>
            <h3>Coming up</h3>
            <ul className="coming">
              {later.map((t) => (
                <li key={t.key}><Link to={`/orders/${t.orderIds[0]}`}>{contents(state, t.qty)}</Link><span>{names(state, t)}</span><span>waits for {LABEL[t.after!].toLowerCase()}</span></li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </main>
  )
}

const names = (s: State, t: Task) => t.orderIds.map((o) => s.orders.find((x) => x.id === o)?.customer).join(', ')

function Job({ state, task: t, words, picked, onPick, onRecord }: {
  state: State; task: Task; words: { open: string; done: string }; picked: boolean; onPick?(): void; onRecord(qty: Amounts, status: 'open' | 'done', sizes?: Record<string, Amounts>): void
}) {
  const [qty, setQty] = useState<Record<string, string>>(Object.fromEntries(Object.entries(t.qty).map(([l, n]) => [l, String(n)])))
  const left = Object.fromEntries(Object.entries(t.qty).map(([l, n]) => [l, sizesLeft(state, lineOf(state, l), t.kind, n)]))
  const [sizes, setSizes] = useState<Record<string, Amounts>>(Object.fromEntries(Object.entries(left).flatMap(([l, s]) => (s ? [[l, s]] : []))))
  const step = state.steps.find((s) => s.id === t.stepId)
  const open = step?.status === 'open'
  const due = dueText(dueOf(state, t.qty))
  const amounts = () => Object.fromEntries(Object.entries(qty).map(([l, v]) => [l, Number(v.replace(',', '.'))]).filter(([, n]) => n !== 0))
  return (
    <form className={`job${open ? ' open' : ''}`} onSubmit={(e) => { e.preventDefault(); onRecord(amounts(), 'done', sizes) }}>
      <span className="pick">{onPick && <input type="checkbox" checked={picked} onChange={onPick} aria-label={`Do ${contents(state, t.qty)} together with others`} />}</span>
      <div className="what">
        {Object.keys(t.qty).map((l) => {
          const line = lineOf(state, l)
          return (
            <div key={l}>
              <label>
                <input inputMode="decimal" value={qty[l]} onFocus={(e) => e.target.select()} onChange={(e) => { setQty({ ...qty, [l]: e.target.value }); if (left[l]) setSizes({ ...sizes, [l]: {} }) }} aria-label={`How many ${line.title}`} />
                <b>{line.unit && line.unit !== 'pcs' ? `${line.unit} ` : ''}{line.title}</b>
              </label>
              <p>{[...Object.entries(line.details ?? {}).filter(([k, v]) => k !== 'Where it comes from' && !line.title.includes(v)).map(([k, v]) => (v === 'Yes' ? k : v)), t.qty[l] !== line.qty && `${count(line.qty, line)} in total`, line.note].filter(Boolean).map((x) => <span key={String(x)}>{x}</span>)}</p>
              {left[l] && <SizeInputs only={Object.keys(left[l])} value={sizes[l] ?? {}} onChange={(v) => { setSizes({ ...sizes, [l]: v }); setQty({ ...qty, [l]: String(sumOf(v)) }) }} />}
            </div>
          )
        })}
        {open && <p className="since">{step.title} since {dayTime(step.at)}{step.facts.Expected && `, expected ${step.facts.Expected}`}</p>}
      </div>
      <div className="who">
        {ordersOf(state, t.qty).map((o) => <Link key={o} to={`/orders/${o}`}>{state.orders.find((x) => x.id === o)?.customer}<small>{state.orders.find((x) => x.id === o)?.number}</small></Link>)}
      </div>
      <span className={due.days < 0 ? 'late' : due.days < 2 ? 'soon' : ''}>{due.text}</span>
      <div className="row">
        {!open && <button type="button" onClick={() => onRecord(amounts(), 'open')}>{words.open}</button>}
        <button className="primary">{words.done}</button>
      </div>
    </form>
  )
}
