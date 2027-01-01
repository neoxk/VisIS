import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { select } from 'd3-selection'
import { zoom, zoomIdentity, type ZoomBehavior } from 'd3-zoom'
import { LOOK, createPhysics, frameGraph, isCurrent, middle, path, storyOf, wrap, type Blob, type Edge, type Framing, type Point } from './graph'
import { KindIcon } from './KindIcon'

interface Props {
  blobs: Blob[]
  edges: Edge[]
  selected: string | null
  /** Where a new blob was dropped. */
  dropped?: Point
  onSelect(id: string | null): void
  /** The + was clicked, or dragged to an empty spot. */
  onAdd(from: string, at?: Point): void
  /** The + on a line was clicked. */
  onInsert(from: string, before: string): void
  /** The + was dragged onto another blob. */
  onConnect(from: string, to: string): void
}

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

export function OrderGraph({ blobs, edges, selected, dropped, onSelect, onAdd, onInsert, onConnect }: Props) {
  const svg = useRef<SVGSVGElement>(null)
  const [physics] = useState(createPhysics)
  const [places, setPlaces] = useState<Record<string, Point>>({})
  const [ways, setWays] = useState(new Map<string, string[]>())
  const [view, setView] = useState(zoomIdentity)
  const [hovered, setHovered] = useState<string | null>(null)
  const [line, setLine] = useState<string | null>(null)
  const [wire, setWire] = useState<{ from: string; to: Point; over: string | null } | null>(null)
  const zoomer = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null)
  /** Keep everything in view until the person moves the view themselves. */
  const follow = useRef(true)
  const framing = useRef<Framing>('current')
  const [mode, setMode] = useState<Framing | null>('current')
  const press = useRef<{ id: string; start: Point; grab: Point; moved: boolean } | null>(null)

  function fit() {
    const el = svg.current
    const all = physics.bodies()
    if (!el || !all.length || !zoomer.current) return
    const { width, height } = el.getBoundingClientRect()
    // Where things are going, so the view doesn't wobble along with them
    const { x, y, k } = frameGraph(all.map((b) => ({ ...b.home, current: !!b.blob && isCurrent(b.blob) })), width, height, framing.current)
    select(el).call(zoomer.current.transform, zoomIdentity.translate(x, y).scale(k))
  }
  const frame = (mode: Framing) => { framing.current = mode; follow.current = true; setMode(mode); fit() }
  const show = () => {
    setPlaces(Object.fromEntries(physics.bodies().map((b) => [b.id, { x: b.x, y: b.y }])))
    if (follow.current && !press.current) fit()
  }

  useLayoutEffect(() => {
    const el = svg.current!
    const z = zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.05, 2.5])
      .filter((e: MouseEvent) => e.type === 'wheel' || (!e.button && !(e.target as Element).closest('.blob')))
      .on('zoom', (e) => { if (e.sourceEvent) { follow.current = false; setMode(null) } setView(e.transform) })
    zoomer.current = z
    select(el).call(z).on('dblclick.zoom', null)
    const resized = new ResizeObserver(() => { if (follow.current) fit() })
    resized.observe(el)
    return () => { select(el).on('.zoom', null); resized.disconnect() }
  }, [])

  useLayoutEffect(() => {
    const first = !physics.bodies().length
    const homes = () => physics.bodies().map((b) => `${b.id}@${b.home.x},${b.home.y}`).join()
    const before = homes()
    setWays(physics.update(blobs, edges, dropped))
    if (first || calm()) physics.goHome()
    else if (homes() !== before) physics.simulation.alpha(0.8).restart()
    show()
  }, [blobs, edges, dropped])

  // A step picked in the overview must be visible even when the canvas was panned.
  useLayoutEffect(() => {
    const b = physics.bodies().find((b) => b.id === selected)
    const el = svg.current
    if (!b || !el || !zoomer.current) return
    const { width, height } = el.getBoundingClientRect()
    const [x, y] = view.apply([b.x, b.y])
    if (x >= 105 * view.k && x <= width - 105 * view.k && y >= 48 * view.k && y <= height - 115 * view.k) return
    follow.current = false
    setMode(null)
    select(el).call(zoomer.current.transform, zoomIdentity.translate(width / 2 - b.x * view.k, height / 2 - b.y * view.k).scale(view.k))
  }, [selected])

  useEffect(() => {
    physics.simulation.on('tick', show).on('end', () => { physics.goHome(); show() })
    return () => { physics.simulation.on('tick', null).on('end', null).stop() }
  }, [])

  const toGraph = (e: PointerEvent): Point => {
    const box = svg.current!.getBoundingClientRect()
    const [x, y] = view.invert([e.clientX - box.left, e.clientY - box.top])
    return { x, y }
  }
  const body = (id: string) => physics.bodies().find((b) => b.id === id)
  const far = (e: PointerEvent, p: Point) => Math.hypot(e.clientX - p.x, e.clientY - p.y) > 5

  // Dragging a blob: the rest follows like it's on springs.
  const grabBlob = (e: PointerEvent<SVGGElement>, id: string) => {
    if (e.button) return
    const b = body(id)
    if (!b) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const p = toGraph(e)
    press.current = { id, start: { x: e.clientX, y: e.clientY }, grab: { x: b.x - p.x, y: b.y - p.y }, moved: false }
  }
  const dragBlob = (e: PointerEvent) => {
    const d = press.current
    const b = d && body(d.id)
    if (!d || !b || (!d.moved && !far(e, d.start))) return
    if (!d.moved) { d.moved = true; if (!calm()) physics.simulation.alphaTarget(0.25).restart() }
    const p = toGraph(e)
    b.fx = b.x = p.x + d.grab.x
    b.fy = b.y = p.y + d.grab.y
    if (calm()) show()
  }
  const dropBlob = (cancelled = false) => {
    const d = press.current
    if (!d) return
    const b = body(d.id)
    if (b) b.fx = b.fy = null
    press.current = null
    physics.simulation.alphaTarget(0)
    if (d.moved) { if (calm()) { physics.goHome(); show() } else physics.simulation.alpha(0.8).restart() }
    if (!d.moved && !cancelled) onSelect(d.id)
  }

  // Dragging the +: onto a blob connects, onto nothing adds there.
  const plusStart = useRef<Point | null>(null)
  const over = (e: PointerEvent, from: string) => {
    const id = document.elementFromPoint(e.clientX, e.clientY)?.closest('.blob')?.getAttribute('data-id') ?? null
    return id !== from && blobs.some((b) => b.id === id && b.kind !== 'line') ? id : null
  }
  const grabPlus = (e: PointerEvent<SVGGElement>) => {
    e.stopPropagation()
    if (e.button) return
    e.currentTarget.setPointerCapture(e.pointerId)
    plusStart.current = { x: e.clientX, y: e.clientY }
  }
  const dragPlus = (e: PointerEvent, from: string) => {
    if (!plusStart.current) return
    e.stopPropagation()
    if (wire || far(e, plusStart.current)) setWire({ from, to: toGraph(e), over: over(e, from) })
  }
  const dropPlus = (e: PointerEvent, from: string) => {
    if (!plusStart.current) return
    e.stopPropagation()
    plusStart.current = null
    setWire(null)
    if (!wire) return onAdd(from)
    const target = over(e, from)
    if (target) onConnect(from, target)
    else onAdd(from, toGraph(e))
  }

  const keys = (action: () => void) => (e: KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    e.stopPropagation()
    action()
  }
  const scale = (k: number) => { follow.current = false; setMode(null); select(svg.current!).call(zoomer.current!.scaleBy, k) }

  const storyId = selected ?? hovered
  const story = useMemo(() => (storyId && !wire ? storyOf(storyId, edges) : null), [storyId, wire, edges])
  const dim = (...ids: string[]) => (story && !ids.every((id) => story.has(id)) ? ' dim' : '')

  const name = (id: string) => blobs.find((b) => b.id === id)?.text ?? ''
  const hasCurrent = blobs.some(isCurrent)
  const activeMode = mode === 'current' && !hasCurrent ? 'whole' : mode
  const connection = edges.find((e) => e.key === line)
  const drawn = edges.flatMap((e) => {
    const points = [e.from, ...(ways.get(e.key) ?? []), e.to].map((id) => places[id])
    return points.every(Boolean) ? [{ e, points }] : []
  })

  return (
    <div className="canvas">
      <div className="graph-toolbar">
        <div className="graph-views" role="group" aria-label="Graph view">
          <button aria-pressed={activeMode === 'current'} disabled={!hasCurrent} onClick={() => frame('current')}>Current status</button>
          <button aria-pressed={activeMode === 'whole'} onClick={() => frame('whole')}>Whole order</button>
        </div>
        <div className="zoom">
          <button onClick={() => scale(1 / 1.3)} aria-label="Zoom out">−</button>
          <span aria-label="Zoom level">{Math.round(view.k * 100)}%</span>
          <button onClick={() => scale(1.3)} aria-label="Zoom in">+</button>
        </div>
      </div>
      <svg ref={svg} role="group" aria-label="Order graph" aria-describedby="graph-help" onClick={(e) => { if (!(e.target as Element).closest('.blob')) onSelect(null) }}>
        <g transform={view.toString()}>
          {drawn.map(({ e, points }) => (
            <g key={e.key} className={`edge${e.dependency ? ' dependency' : ''}${e.ahead ? ' ahead' : ''}${story?.has(e.from) && story.has(e.to) ? ' lit' : ''}${dim(e.from, e.to)}`}
              tabIndex={0} role="img" aria-label={e.label} onFocus={() => setLine(e.key)} onBlur={() => setLine(null)}
              onPointerEnter={() => setLine(e.key)} onPointerLeave={() => setLine(null)}>
              <title>{e.label}</title>
              <path className="reach-line" d={path(points)} />
              <path className="thread" d={path(points)} />
            </g>
          ))}
          {wire && places[wire.from] && <line className="wire" x1={places[wire.from].x} y1={places[wire.from].y} x2={wire.to.x} y2={wire.to.y} />}
          {blobs.map((b) => {
            const p = places[b.id]
            if (!p) return null
            const at = b.r * 0.71 + 6
            const text = wrap(b.text)
            const around = 2 * Math.PI * (b.r + 4)
            return (
              <g key={b.id} data-id={b.id} className={`blob ${b.look}${b.kind === 'problem' ? (b.reworkRecorded ? ' recovered' : ' problem') : ''}${b.draft ? ' draft' : ''}${selected === b.id ? ' selected' : ''}${wire?.over === b.id ? ' target' : ''}${dim(b.id)}`}
                transform={`translate(${p.x},${p.y})`} onPointerEnter={() => setHovered(b.id)} onPointerLeave={() => setHovered(null)}>
                <g className="body" role="button" tabIndex={0} aria-pressed={selected === b.id} aria-label={[b.text, LOOK[b.look], ...b.sub].join(', ')}
                  onFocus={() => setHovered(b.id)} onBlur={() => setHovered(null)}
                  onPointerDown={(e) => grabBlob(e, b.id)} onPointerMove={dragBlob} onPointerUp={() => dropBlob()} onPointerCancel={() => dropBlob(true)}
                  onKeyDown={keys(() => onSelect(b.id))}>
                  <title>{[b.text, LOOK[b.look], ...b.sub].join('\n')}</title>
                  <circle className="reach" r={b.r + 12} />
                  <circle className="ring" r={b.r + (b.line ? 9 : 5)} />
                  <circle className="dot" r={b.r} />
                  {b.line && <>
                    <circle className="track" r={b.r + 4} />
                    <circle className="progress" r={b.r + 4} transform="rotate(-90)" strokeDasharray={`${around * (b.progress ?? 0)} ${around}`} />
                  </>}
                  {b.kind !== 'line' && <KindIcon kind={b.kind} size={b.r * 1.15} />}
                  <text y={b.r + (b.line ? 27 : 22)}>
                    {text.map((l, i) => <tspan key={i} x={0} dy={i ? 19 : 0}>{l}</tspan>)}
                    {b.sub.flatMap((l) => wrap(l, 23, b.sub.length > 1 ? 1 : 2)).slice(0, 4 - text.length).map((l, i) => <tspan key={'s' + i} className="sub" x={0} dy={18}>{l}</tspan>)}
                  </text>
                </g>
                {!b.draft && (
                  <g className="plus" role="button" tabIndex={0} aria-label={`Add what follows ${b.text}`} transform={`translate(${at},${-at})`}
                    onPointerDown={grabPlus} onPointerMove={(e) => dragPlus(e, b.id)} onPointerUp={(e) => dropPlus(e, b.id)}
                    onPointerCancel={() => { plusStart.current = null; setWire(null) }} onKeyDown={keys(() => onAdd(b.id))}>
                    <circle className="reach" r={14} />
                    <circle className="disc" r={9} />
                    <path d="M-4,0H4M0,-4V4" />
                  </g>
                )}
              </g>
            )
          })}
          {!wire && drawn.map(({ e, points }) => {
            // Lines to the future always show their +, others when pointed at
            if (blobs.some((b) => b.draft && (b.id === e.from || b.id === e.to))) return null
            const m = middle(points)
            return (
              <g key={e.key} className={`plus between blob${e.ahead ? ' ahead' : ''}${line === e.key ? ' near' : ''}${dim(e.from, e.to)}`} role="button" tabIndex={0}
                aria-label={`Put something between ${name(e.from)} and ${name(e.to)}`} transform={`translate(${m.x},${m.y})`}
                onPointerEnter={() => setLine(e.key)} onPointerLeave={() => setLine(null)} onClick={() => onInsert(e.from, e.to)} onKeyDown={keys(() => onInsert(e.from, e.to))}>
                <circle className="reach" r={14} />
                <circle className="disc" r={8} />
                <path d="M-3.5,0H3.5M0,-3.5V3.5" />
              </g>
            )
          })}
        </g>
      </svg>
      <div className="graph-key">
        <div className="graph-legend" aria-label="Graph legend">
          {(['done', 'next', 'open', 'waiting', 'later'] as const).map((look) => <span key={look} className={look}><i />{LOOK[look]}</span>)}
          <span className="dependency"><i />Prerequisite</span>
        </div>
        <p id="graph-help">{connection?.label ?? (selected ? 'Selected path highlighted. Click the background or press Escape to clear.' : 'Drag to pan · Select a step for details · + adds a step or prerequisite')}</p>
      </div>
    </div>
  )
}
