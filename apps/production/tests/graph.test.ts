import { describe, expect, it } from 'vitest'
import { BLOB, PASSING, blobsOf, createPhysics, frameGraph, isCurrent, layout, storyOf, wrap } from '../src/components/graph'
import { seed } from '../src/data/seed'
import { addStep, connect } from '../src/domain/actions'
import { tasks } from '../src/domain/rules'

const all = tasks(seed)
const graph = (id: string) => blobsOf(seed, id, all)

describe('the graph of an order', () => {
  it.each(seed.orders.map((o) => o.id))('%s: nothing overlaps, lines run left to right and go around other blobs', (id) => {
    const { blobs, edges } = graph(id)
    const { places, ways } = layout(blobs, edges)
    const at = (x: string) => places.get(x)!
    const isBlob = new Set(blobs.map((b) => b.id))
    const spots = [...places]
    for (const [a, p] of spots)
      for (const [b, q] of spots)
        if (a !== b && p.x === q.x && p.y <= q.y)
          expect(q.y - p.y, `${a} / ${b}`).toBeGreaterThanOrEqual((isBlob.has(a) ? BLOB : PASSING).down + (isBlob.has(b) ? BLOB : PASSING).up - 0.001)
    for (const e of edges) {
      expect(at(e.to).x).toBeGreaterThan(at(e.from).x)
      // One stop in every column it passes
      expect(ways.get(e.key)!.length).toBe(blobs.find((b) => b.id === e.to)!.depth - blobs.find((b) => b.id === e.from)!.depth - 1)
    }
  })
  it('shows the whole road ahead, with what can be done now standing out', () => {
    const { blobs } = graph('1042')
    expect(blobs.filter((b) => b.step).length).toBe(8)
    expect(blobs.filter((b) => b.task).map((b) => `${b.look}: ${b.text}${b.sub.map((x) => ` (${x})`)}`)).toEqual([
      'next: 20 to press', 'next: To invoice (30 Majice + Transparent 300 × 100 cm)', 'later: 20 to pack', 'later: 20 to deliver', 'later: 20 to invoice'])
  })
  it('says how much was delivered and who it was shared with', () => {
    const subs = Object.fromEntries(graph('1042').blobs.map((b) => [b.id, b.sub]))
    expect(subs).toMatchObject({ a1: ['30 of 50 delivered'], a2: ['Delivered'], p1: ['with Kavarna Lipa', '22 Dec'], p2: ['DTF printer', '28 Dec'] })
  })
  it('a step dropped in between takes its place in the row', () => {
    const s = structuredClone(seed)
    const press = all.find((t) => t.key === 'a1/press/now')!
    addStep(s, { kind: 'material', title: 'Shirts ordered', qty: { a1: 20 }, from: ['p2'], before: press.key, status: 'open', by: 'test' }, '2026-12-29T10:00', (hint) => hint)
    const { blobs } = blobsOf(s, '1042', tasks(s))
    const depth = (text: string) => blobs.find((b) => b.text === text)!.depth
    expect([depth('20 DTF printed'), depth('20 Shirts ordered'), depth('20 to press')]).toEqual([1, 2, 3])
  })
  it('products keep their order, whatever gets connected', () => {
    const s = structuredClone(seed)
    connect(s, 'h1', '1042/pack/later', '2026-12-29T10:00', (hint) => hint)
    const { blobs, edges } = blobsOf(s, '1042', tasks(s))
    const { places } = layout(blobs, edges)
    expect(places.get('a1')!.y).toBeLessThan(places.get('a2')!.y)
  })
  it('the story of a blob leaves out its siblings', () => {
    const story = storyOf('r1', graph('1042').edges)
    expect(story.has('l1') && story.has('a1')).toBe(true)
    expect(story.has('p2')).toBe(false)
  })
  it('distinguishes awaiting supplies from work in progress, using the same stored status', () => {
    const { blobs, edges } = graph('1046')
    expect(blobs.find((b) => b.id === 'm2')?.look).toBe('waiting')
    expect(blobs.find((b) => b.id === 's2')?.look).toBe('open')
    expect(edges.filter((e) => e.from === 'm2').every((e) => e.dependency)).toBe(true)
    expect(edges.find((e) => e.from === 's1' && e.to === 's2')?.dependency).toBe(false)
  })
  it('only mutes an old problem when completed follow-up covers the affected amount', () => {
    const s = structuredClone(seed)
    const problem = () => blobsOf(s, '1039', tasks(s)).blobs.find((b) => b.id === 'e3')!
    expect(problem().reworkRecorded).toBe(true)
    const reprint = s.steps.find((x) => x.id === 'e4')!
    reprint.status = 'planned'
    expect(problem().reworkRecorded).toBe(false)
    reprint.status = 'done'
    reprint.qty.e1 = 2
    expect(problem().reworkRecorded).toBe(false)
  })
  it('derives changed material status without changing or storing graph data', () => {
    const s = structuredClone(seed)
    s.steps.find((x) => x.id === 'm2')!.status = 'done'
    const before = structuredClone(s)
    const { blobs } = blobsOf(s, '1046', tasks(s))
    expect(blobs.find((b) => b.id === 'm2')?.look).toBe('done')
    expect(s).toEqual(before)
  })
})

describe('framing the graph', () => {
  it.each(seed.orders.map((o) => o.id))('fits all of %s, including its labels, on a laptop', (id) => {
    const { blobs, edges } = graph(id)
    const points = [...layout(blobs, edges).places.values()]
    const { x, y, k } = frameGraph(points, 770, 480, 'whole')
    for (const p of points) {
      expect(x + (p.x - 105) * k).toBeGreaterThanOrEqual(19.99)
      expect(x + (p.x + 105) * k).toBeLessThanOrEqual(750.01)
      expect(y + (p.y - 48) * k).toBeGreaterThanOrEqual(19.99)
      expect(y + (p.y + 115) * k).toBeLessThanOrEqual(460.01)
    }
  })
  it('keeps current status readable and falls back to the whole graph when finished', () => {
    const { blobs, edges } = graph('1046')
    const places = layout(blobs, edges).places
    const points = blobs.map((b) => ({ ...places.get(b.id)!, current: isCurrent(b) }))
    expect(frameGraph(points, 770, 480, 'current').k).toBeGreaterThanOrEqual(0.9)
    const finished = points.map((p) => ({ ...p, current: false }))
    expect(frameGraph(finished, 770, 480, 'current')).toEqual(frameGraph(finished, 770, 480, 'whole'))
  })
  it('fits a large order instead of enforcing a minimum zoom that clips it', () => {
    const points = Array.from({ length: 60 }, (_, i) => ({ x: i % 10 * 192, y: Math.floor(i / 10) * 162 }))
    const { x, y, k } = frameGraph(points, 770, 480, 'whole')
    expect(k).toBeLessThan(0.7)
    expect(x + (points.at(-1)!.x + 105) * k).toBeLessThanOrEqual(750.01)
    expect(y + (points.at(-1)!.y + 115) * k).toBeLessThanOrEqual(460.01)
  })
  it('keeps both partial delivery and pressing visible at fractional viewport widths', () => {
    const { blobs, edges } = graph('1042')
    const places = layout(blobs, edges).places
    const points = blobs.map((b) => ({ ...places.get(b.id)!, current: isCurrent(b) }))
    const { x, y, k } = frameGraph(points, 874.28125, 735.421875, 'current')
    for (const p of points.filter((p) => p.current)) {
      expect(x + (p.x - 105) * k).toBeGreaterThanOrEqual(19.99)
      expect(x + (p.x + 105) * k).toBeLessThanOrEqual(854.29125)
      expect(y + (p.y - 48) * k).toBeGreaterThanOrEqual(19.99)
      expect(y + (p.y + 115) * k).toBeLessThanOrEqual(715.431875)
    }
  })
})

it('everything returns to its place after being dragged', () => {
  const { blobs, edges } = graph('1042')
  const physics = createPhysics()
  physics.update(blobs, edges)
  const b = physics.bodies().find((x) => x.id === 'k1')!
  b.fx = b.x + 200; b.fy = b.y + 90
  physics.simulation.alpha(0.5).tick(40)
  const neighbour = physics.bodies().find((x) => x.id === 'l1')!
  expect(neighbour.x - neighbour.home.x).toBeGreaterThan(20)
  b.fx = b.fy = null
  physics.simulation.alpha(1).tick(300)
  for (const x of physics.bodies()) expect(Math.hypot(x.x - x.home.x, x.y - x.home.y)).toBeLessThan(2)
})
it('wraps to two lines', () => expect(wrap('200 Round stickers with a very long name')).toEqual(['200 Round stickers', 'with a very long…']))
