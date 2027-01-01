import type { Kind } from '../domain/types'

/** Drawn on a 24 grid around 0,0, one stroke width. */
const DRAWING: Record<Kind, string> = {
  material: 'M0,-8L9,-3.5L0,1L-9,-3.5ZM-9,1L0,5.5L9,1M-9,5L0,9.5L9,5',
  prepare: 'M-8,8L-6,2L4,-8L8,-4L-2,6ZM1,-5L5,-1',
  dtf: 'M-8,-9H8V-4H-8ZM-5,-4V4a5,5 0 0 0 10,0V-4M-5,1H5',
  wide: 'M-10,-8H10V-2H-10ZM-7,-2V9H7V-2M-3,3H3',
  sheet: 'M-5,-3V-9H5V-3M-5,5H-9V-3H9V5H5M-5,2H5V9H-5Z',
  item: 'M-7,-8H4V8H-7ZM4,-4H7a2,2 0 0 1 2,2V2a2,2 0 0 1 -2,2H4M-4,0H1',
  engrave: 'M0,-9V1M-3,1H3L0,6ZM-9,9H9',
  laminate: 'M-9,-3H9M-9,3H9M-6,-8a3,3 0 1 0 0.1,0M6,3a3,3 0 1 0 0.1,0',
  mount: 'M-8,-8H5V5H-8ZM-4,8H8V-4',
  fold: 'M-9,-6L-3,-9V6L-9,9ZM-3,-9L3,-6V9L-3,6M3,-6L9,-9V6L3,9',
  hem: 'M-9,-7H9V7H-9ZM-6,-4h.1M6,-4h.1M-6,4h.1M6,4h.1',
  eyelets: 'M0,-8a8,8 0 1 0 0.1,0M0,-3a3,3 0 1 0 0.1,0',
  press: 'M-9,8H9M-8,4H8V0H-8ZM0,0V-6M-5,-8H5',
  assemble: 'M-8,-1H-1V-8H-8ZM1,8H8V1H1ZM-8,8H-1V1H-8ZM4.5,-8V-1M1,-4.5H8',
  make: 'M7,-8a5,5 0 0 0 -6,6L-8,5L-5,8L2,1a5,5 0 0 0 6,-6L5,-2L2,-5Z',
  fit: 'M-9,1L0,-8L9,1M-6,-1V8H6V-1M-2,8V3H2V8',
  cut: 'M-3.5,-3.5L8,8M-3.5,3.5L8,-8M-8.5,-6a2.6,2.6 0 1 0 5.2,0a2.6,2.6 0 1 0 -5.2,0M-8.5,6a2.6,2.6 0 1 0 5.2,0a2.6,2.6 0 1 0 -5.2,0',
  pack: 'M-8,-4.5L0,-9L8,-4.5V4.5L0,9L-8,4.5ZM-8,-4.5L0,0L8,-4.5M0,0V9',
  deliver: 'M-10,-6H2V4H-10ZM2,-2H6L10,1.5V4H2M-7.5,6a2,2 0 1 0 4,0a2,2 0 1 0 -4,0M3.5,6a2,2 0 1 0 4,0a2,2 0 1 0 -4,0',
  invoice: 'M-6,-9H3L7,-5V9H-6ZM-2.5,0H3.5M-2.5,4H3.5',
  problem: 'M0,-8V2M0,6.5V7.5',
}
export const KindIcon = ({ kind, size }: { kind: Kind; size: number }) => (
  <path className="icon-mark" d={DRAWING[kind]} transform={`scale(${size / 24})`} />
)
