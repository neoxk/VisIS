// What the graph of one order consists of, where it sits, and how it moves. No React.
import { forceSimulation, type SimulationNodeDatum } from 'd3-force'
import { DRAFT } from '../domain/actions'
import { contents, count, delivered, lineOf, linesOf, ordersOf, parentsOf, stepsOf, stepText, taskText, type Task } from '../domain/rules'
import type { Kind, Line, State, Step } from '../domain/types'
import { day } from './format'

export interface Blob {
  id: string
  /** next: can be done now. later: waits for something. */
  look: 'line' | 'done' | 'open' | 'waiting' | 'next' | 'later'
  kind: Kind | 'line'
  text: string
  /** How and when, one thing per line. */
  sub: string[]
  from: string[]
  depth: number
  lane: number
  r: number
  draft: boolean
  line?: Line
  step?: Step
  task?: Task
  /** Share of an order line that was delivered. */
  progress?: number
  /** Completed follow-up covers the affected quantities; no separate graph state is stored. */
  reworkRecorded?: boolean
}
export interface Edge {
  key: string
  from: string
  to: string
  ahead: boolean
  /** Share of what was ordered that goes this way. */
  share: number
  dependency: boolean
  label: string
}

const RADIUS = { line: 21, done: 16, open: 20, waiting: 20, next: 20, later: 16 }

export const LOOK = { line: 'Product', done: 'Recorded', open: 'In progress', waiting: 'Awaiting materials', next: 'Ready', later: 'Later' }
export const isCurrent = (b: Blob) => ['next', 'open', 'waiting'].includes(b.look)

export function blobsOf(state: State, orderId: string, tasks: Task[]): { blobs: Blob[]; edges: Edge[] } {
  const lines = linesOf(state, orderId)
  const laneOf = (qty: object) => {
    const mine = lines.flatMap((l, i) => (l.id in qty ? [i] : []))
    return mine.reduce((a, b) => a + b, 0) / (mine.length || 1)
  }
  const several = (qty: object) => lines.filter((l) => l.id in qty).length > 1

  const blobs: Blob[] = lines.map((line, i) => {
    const n = delivered(state, line)
    return {
      id: line.id, line, look: 'line', kind: 'line', text: `${line.qty === 1 && line.unit === 'pcs' ? '' : `${count(line.qty, line)} `}${line.title}`,
      sub: line.cancelled ? ['Cancelled'] : !n ? [] : [n < line.qty ? `${n} of ${count(line.qty, line)} delivered` : 'Delivered'],
      from: [], depth: 0, lane: i, r: RADIUS.line, draft: false, progress: n / line.qty,
    }
  })
  for (const s of stepsOf(state, orderId)) {
    const others = ordersOf(state, s.qty).filter((o) => o !== orderId)
    const waits = s.status === 'planned' && tasks.find((t) => t.stepId === s.id)?.after
    const look = s.status === 'done' ? 'done' : s.status === 'open' ? (s.kind === 'material' ? 'waiting' : 'open') : waits ? 'later' : 'next'
    const reworkRecorded = s.kind === 'problem' && Object.entries(s.qty).filter(([id]) => lines.some((l) => l.id === id)).every(([id, n]) =>
      state.steps.filter((x) => x.from.includes(s.id) && x.status === 'done' && !x.supply && x.kind !== 'problem' && x.kind !== 'invoice')
        .reduce((sum, x) => sum + (x.qty[id] ?? 0), 0) >= n)
    const what = several(s.qty) ? contents(state, s.qty, orderId) : ''
    const when = s.status === 'done' ? day(s.at)
      : s.status === 'open' ? (s.facts.Expected ? `expected ${s.facts.Expected}` : s.kind === 'material' ? 'waiting' : `since ${day(s.at)}`) : ''
    blobs.push({
      id: s.id, step: s, look, kind: s.kind, text: stepText(state, s, orderId),
      sub: [reworkRecorded ? 'Rework recorded' : what || (others.length ? `with ${others.map((o) => state.orders.find((x) => x.id === o)?.customer).join(', ')}` : (s.facts.Machine ?? '')), when].filter(Boolean),
      from: parentsOf(state, s), depth: 0, lane: laneOf(s.qty), r: RADIUS[look], draft: s.id === DRAFT,
      reworkRecorded,
    })
  }
  for (const t of tasks) {
    if (t.stepId || !t.orderIds.includes(orderId)) continue
    const look = t.after ? 'later' : 'next'
    blobs.push({
      id: t.key, task: t, look, kind: t.kind, text: taskText(state, t, orderId), from: t.from, depth: 0, lane: laneOf(t.qty), r: RADIUS[look], draft: false,
      sub: several(t.qty) ? [contents(state, t.qty, orderId)] : t.after === 'material' ? ['waits for material'] : [],
    })
  }

  const byId = new Map(blobs.map((b) => [b.id, b]))
  const depths = new Map<string, number>()
  const depth = (b: Blob): number => {
    const known = depths.get(b.id)
    if (known !== undefined) return known
    const d = Math.max(-1, ...b.from.map((f) => depth(byId.get(f)!))) + 1
    depths.set(b.id, d)
    return d
  }
  for (const b of blobs) {
    b.from = b.from.filter((f) => byId.has(f)) // steps of other orders aren't in this graph
    if (b.kind !== 'line' && !b.from.length) b.from = lines.filter((l) => l.id in (b.step ?? b.task)!.qty).map((l) => l.id)
  }
  for (const b of blobs) b.depth = depth(b)

  const amount = (b: Blob, line: string) => (b.line ? (b.id === line ? b.line.qty : 0) : ((b.step ?? b.task)!.qty[line] ?? 0))
  const share = (a: Blob, b: Blob) => Math.max(...lines.map((l) => Math.min(amount(a, l.id), amount(b, l.id)) / lineOf(state, l.id).qty))
  return {
    blobs,
    edges: blobs.flatMap((b) => b.from.map((f) => {
      const a = byId.get(f)!
      const dependency = a.kind === 'material' || b.kind === 'material' || !!a.step?.supply || !!b.step?.supply
      return {
        key: `${f}>${b.id}`, from: f, to: b.id, ahead: b.look === 'next' || b.look === 'later', share: Math.min(1, share(a, b)), dependency,
        // Quantities belong to the steps. A link does not store a batch allocation.
        label: `${dependency ? 'Prerequisite' : 'Follows'}: ${a.text} → ${b.text}. ${contents(state, (b.step ?? b.task)!.qty, orderId)}`,
      }
    })),
  }
}

/** The blob and everything that led to it or comes from it. */
export function storyOf(id: string, edges: Edge[]): Set<string> {
  const seen = new Set([id])
  const walk = (at: string, a: 'from' | 'to', b: 'from' | 'to') => {
    for (const e of edges) if (e[a] === at && !seen.has(e[b])) { seen.add(e[b]); walk(e[b], a, b) }
  }
  walk(id, 'from', 'to')
  walk(id, 'to', 'from')
  return seen
}

// Layout --------------------------------------------------------------------

export type Point = { x: number; y: number }
export type Framing = 'whole' | 'current'

/** Whole means every label fits. Current keeps readable type and can be panned. */
export function frameGraph(points: (Point & { current?: boolean })[], width: number, height: number, mode: Framing) {
  if (!points.length || width <= 0 || height <= 0) return { x: 0, y: 0, k: 1 }
  const current = points.filter((p) => p.current)
  const focus = mode === 'current' && current.length > 0
  const shown = focus ? current : points
  const left = Math.min(...shown.map((p) => p.x)) - 105, right = Math.max(...shown.map((p) => p.x)) + 105
  const top = Math.min(...shown.map((p) => p.y)) - 48, bottom = Math.max(...shown.map((p) => p.y)) + 115
  const w = Math.max(1, width - 40), h = Math.max(1, height - 40)
  const fit = Math.min(1.15, w / (right - left), h / (bottom - top))
  const k = focus ? Math.max(0.9, fit) : fit
  const first = shown.slice().sort((a, b) => a.x - b.x)[0]
  const x = k * (right - left) <= w + 0.001 ? width / 2 - k * (left + right) / 2 : width / 2 - k * first.x
  const y = k * (bottom - top) <= h + 0.001 ? 20 + Math.min(60, (h - k * (bottom - top)) / 3) - k * top : 68 - k * first.y
  return { x, y, k }
}

const COLUMN = 192
/** Room above and below the middle: a blob has its text underneath, a passing line needs little. */
export const BLOB = { up: 50, down: 112 }
export const PASSING = { up: 30, down: 30 }

interface Spot { id: string; col: number; y: number; up: number; down: number; before: [Spot, number][]; next: [Spot, number][] }

/** Straight rows, bending only where work splits or joins. Long lines get their own way around the steps they skip. */
export function layout(blobs: Blob[], edges: Edge[]): { places: Map<string, Point>; ways: Map<string, string[]> } {
  const spots = new Map<string, Spot>()
  const columns: Spot[][] = []
  const put = (id: string, col: number, y: number, room: typeof BLOB) => {
    const spot: Spot = { id, col, y, ...room, before: [], next: [] }
    spots.set(id, spot);
    (columns[col] ??= []).push(spot)
    return spot
  }
  for (const b of blobs) put(b.id, b.depth, b.lane * 100, BLOB)
  const ways = new Map<string, string[]>()
  for (const e of edges) {
    const a = spots.get(e.from)!, b = spots.get(e.to)!
    const weight = 0.1 + e.share ** 2 // the bulk goes straight on, the small part steps aside
    let last = a
    const way: string[] = []
    for (let col = a.col + 1; col <= b.col; col++) {
      const spot = col === b.col ? b : put(`${e.key}@${col}`, col, a.y, PASSING)
      last.next.push([spot, weight])
      spot.before.push([last, weight])
      if (spot !== b) way.push(spot.id)
      last = spot
    }
    ways.set(e.key, way)
  }

  /** Closest to where everything wants to be, without overlap. */
  const settle = (column: Spot[], side: 'before' | 'next') => {
    const want = new Map(column.map((s) => {
      const links = s[side]
      const sum = links.reduce((n, [, w]) => n + w, 0)
      return [s, sum ? links.reduce((n, [o, w]) => n + o.y * w, 0) / sum : s.y]
    }))
    // Products always stay in the order they were ordered in
    if (column !== columns[0]) column.sort((a, b) => want.get(a)! - want.get(b)! || a.y - b.y)
    let offset = 0
    const groups: { sum: number; members: [Spot, number][] }[] = []
    column.forEach((s, i) => {
      if (i) offset += column[i - 1].down + s.up
      let group = { sum: want.get(s)! - offset, members: [[s, offset] as [Spot, number]] }
      for (let g = groups.at(-1); g && g.sum / g.members.length > group.sum / group.members.length; g = groups.at(-1)) {
        groups.pop()
        group = { sum: g.sum + group.sum, members: [...g.members, ...group.members] }
      }
      groups.push(group)
    })
    for (const g of groups) for (const [s, o] of g.members) s.y = g.sum / g.members.length + o
  }
  for (let i = 0; i < 3; i++) {
    for (const c of columns) settle(c, 'before')
    for (const c of [...columns].reverse()) settle(c, 'next')
  }
  for (const c of columns) settle(c, 'before')
  return { places: new Map([...spots].map(([id, s]) => [id, { x: s.col * COLUMN, y: s.y }])), ways }
}

// Movement ------------------------------------------------------------------

interface Body extends SimulationNodeDatum { id: string; x: number; y: number; home: Point; blob?: Blob }

/** Everything rests exactly at home. Pull one blob away and its neighbours come along on springs. */
export function createPhysics() {
  let bodies: Body[] = []
  let links: [Body, Body][] = []
  const simulation = forceSimulation<Body>().velocityDecay(0.45).stop().force('springs', (alpha) => {
    for (const b of bodies) {
      b.vx! += (b.home.x - b.x) * 0.22 * Math.min(1, alpha * 4)
      b.vy! += (b.home.y - b.y) * 0.22 * Math.min(1, alpha * 4)
    }
    for (const [a, b] of links) {
      const x = (a.x - a.home.x - b.x + b.home.x) * 0.2, y = (a.y - a.home.y - b.y + b.home.y) * 0.2
      a.vx! -= x; a.vy! -= y; b.vx! += x; b.vy! += y
    }
  })
  const goHome = () => { for (const b of bodies) Object.assign(b, b.home, { vx: 0, vy: 0 }) }

  return {
    simulation,
    goHome,
    bodies: () => bodies,
    /** Existing blobs move from where they are; new ones grow out of what they follow. */
    update(blobs: Blob[], edges: Edge[], dropped?: Point) {
      const { places, ways } = layout(blobs, edges)
      const old = new Map(bodies.map((b) => [b.id, b]))
      const gone = bodies.filter((b) => b.blob && !places.has(b.id))
      const byId = new Map(blobs.map((b) => [b.id, b]))
      bodies = [...places].map(([id, home]) => {
        const blob = byId.get(id)
        const known = old.get(id)
        if (known) return Object.assign(known, { home, blob })
        if (!old.size) return { id, home, blob, ...home }
        if (blob?.draft && dropped) return { id, home, blob, ...dropped }
        // "20 to press" turns into "20 Pressed" on the same spot.
        const was = blob ? gone.findIndex((g) => g.blob!.kind === blob.kind && g.blob!.lane === blob.lane) : -1
        const start = was >= 0 ? gone.splice(was, 1)[0] : blob?.from.map((f) => old.get(f)).find(Boolean)
        return { id, home, blob, x: start?.x ?? home.x, y: start?.y ?? home.y }
      })
      const at = new Map(bodies.map((b) => [b.id, b]))
      links = edges.flatMap((e) => {
        const way = [e.from, ...ways.get(e.key)!, e.to].map((id) => at.get(id)!)
        return way.slice(1).map((b, i): [Body, Body] => [way[i], b])
      })
      simulation.nodes(bodies)
      return ways
    },
  }
}

/** A line through all points that leaves and arrives level. */
export function path(points: Point[]): string {
  return points.slice(1).reduce((d, b, i) => {
    const a = points[i]
    const bend = (b.x - a.x) / 2
    return `${d}C${a.x + bend},${a.y} ${b.x - bend},${b.y} ${b.x},${b.y}`
  }, `M${points[0].x},${points[0].y}`)
}
/** Middle of the last stretch. */
export const middle = (points: Point[]): Point => {
  const [a, b] = points.slice(-2)
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

export function wrap(text: string, width = 19, most = 2): string[] {
  const lines = ['']
  for (const word of text.split(' ')) {
    const last = lines.length - 1
    if (!lines[last]) lines[last] = word
    else if (`${lines[last]} ${word}`.length <= width) lines[last] += ` ${word}`
    else lines.push(word)
  }
  const cut = (t: string, more: boolean) => (t.length > width || more ? `${t.slice(0, width - 1).trimEnd()}…` : t)
  return lines.slice(0, most).map((l, i) => cut(l, i === most - 1 && lines.length > most))
}
