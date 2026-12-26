export type Pt = [number, number];
export type Pos = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw' | 'c';

export interface Style {
  /** Palette slot (0-based) used when no color is given; undefined means neutral ink. */
  slot?: number;
  color?: string;
  fill?: string;
  width?: number;
  opacity?: number;
  dash?: 'dashed' | 'dotted' | 'solid';
  size?: number;
  bold?: boolean;
  boxed?: boolean;
  pos?: Pos;
  dx?: number;
  dy?: number;
}

export type Item = { style: Style; label?: string } & (
  | { type: 'curve'; runs: Pt[][]; step?: boolean; dots?: boolean; smooth?: boolean }
  | { type: 'points'; pts: Pt[] }
  | { type: 'bars'; pts: Pt[]; w: number; series: number }
  | { type: 'area'; runs: { x: number; lo: number; hi: number }[][] }
  | { type: 'rule'; axis: 'x' | 'y'; at: number }
  | { type: 'band'; axis: 'x' | 'y'; a: number; b: number }
  | { type: 'line'; pts: Pt[]; startArrow?: boolean; endArrow?: boolean; labelAt?: 'mid' | 'tip'; closed?: boolean; guide?: boolean }
  | { type: 'circle'; c: Pt; r: number; guide?: boolean }
  | { type: 'arc'; c: Pt; r: number; a: number; b: number; endArrow?: boolean; startArrow?: boolean }
  | { type: 'text'; at: Pt }
  | { type: 'marker'; at: Pt }
  | { type: 'span'; a: number; b: number; at?: number }
);

export interface AxisSpec {
  name: string;
  range?: [number, number];
  step?: number;
  ticks?: number[];
  label?: string;
  log?: boolean;
  categories?: string[];
}

export interface Seg {
  t0: number;
  t1: number;
  kind: 'level' | 'bus' | 'x' | 'z';
  level?: 0 | 1;
  weak?: boolean;
  label?: string;
  shade?: number;
  /** Draw an arrow on the edge that starts this segment. */
  arrow?: boolean;
}
export interface Lane { type: 'signal' | 'section' | 'gap'; name: string; segs: Seg[]; breaks: number[]; style: Style }
export interface TimeRef { t: number; lane?: number }
export interface TimingEdge { a: Required<TimeRef>; b: Required<TimeRef>; curved: boolean; both: boolean; label?: string; style: Style }
export interface TimingSpan { a: TimeRef; b: TimeRef; label?: string; style: Style }

interface PanelBase { title?: string; height?: number; notes: string[]; line: number }
export interface AxesPanel extends PanelBase { kind: 'axes'; x: AxisSpec; y: AxisSpec; items: Item[]; grid: boolean; equal: boolean; legend?: string }
export interface DrawPanel extends PanelBase { kind: 'canvas' | 'phasor'; items: Item[]; bounds?: [Pt, Pt]; radius: number; rotate: boolean }
export interface TimingPanel extends PanelBase {
  kind: 'timing'; lanes: Lane[]; edges: TimingEdge[]; spans: TimingSpan[]; end: number; ticks: boolean; period: number; unit: string;
}
export type Panel = AxesPanel | DrawPanel | TimingPanel;

export interface Figure {
  title?: string;
  width: number;
  height?: number;
  theme?: 'light' | 'dark';
  layout?: [number, number];
  panels: Panel[];
}
