import { FigError, formatIssue, type Issue } from './errors.js';
import { interpret } from './interpret.js';
import { draw, type HoverPanel, type Rendered, type RenderOptions } from './render.js';

export { FigError, formatIssue };
export type { HoverPanel, Issue, Rendered, RenderOptions };
export { FUNCTION_NAMES } from './expr.js';

/** Turns figure text into an SVG string. Throws FigError when the text has mistakes. */
export function render(source: string, options?: RenderOptions): string {
  return renderDetailed(source, options).svg;
}
/** Like render(), plus the size and the data needed for a hover readout. */
export function renderDetailed(source: string, options: RenderOptions = {}): Rendered {
  const id = options.id && /^[A-Za-z][\w-]*$/.test(options.id) ? options.id : `fs${hash(source)}`;
  return draw(interpret(source), id, options);
}
/** Lists all mistakes in a figure; an empty list means it can be drawn. */
export function check(source: string): Issue[] {
  try { renderDetailed(source); return []; } catch (e) {
    if (e instanceof FigError) return e.issues;
    throw e;
  }
}
function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}
