/** Entry of dist/figscript.min.js: use it like Mermaid, with one script tag. */
import { check, FigError, render, renderDetailed, type RenderOptions } from '../core/index.js';
import { attachHover } from './hover.js';

export interface RunOptions extends RenderOptions {
  selector?: string;
  root?: ParentNode;
  hover?: boolean;
}
export const SELECTOR = '.figscript, code.language-figscript, script[type="text/figscript"]';

/** Draws every figure block that was not drawn yet. Returns how many were found. */
export function run(o: RunOptions = {}): number {
  const blocks = [...(o.root ?? document).querySelectorAll<HTMLElement>(o.selector ?? SELECTOR)].filter((b) => !b.dataset.figscriptDone);
  for (const b of blocks) {
    b.dataset.figscriptDone = 'true';
    // A Markdown renderer gives <pre><code>; replace the whole <pre>.
    const old = b.tagName === 'CODE' && b.parentElement?.tagName === 'PRE' ? b.parentElement : b;
    const box = document.createElement('div');
    box.className = 'figscript-figure';
    box.dataset.figscriptDone = 'true';
    draw(box, b.textContent ?? '', o);
    old.replaceWith(box);
  }
  return blocks.length;
}

/** Draws one figure into an element. Shows the mistakes there when the text cannot be drawn. */
export function draw(target: HTMLElement, source: string, o: RunOptions = {}): boolean {
  try {
    const r = renderDetailed(source, o);
    target.innerHTML = r.svg;
    if (o.hover !== false) attachHover(target.querySelector('svg')!, r.hover);
    return true;
  } catch (e) {
    const pre = document.createElement('pre');
    pre.className = 'figscript-error';
    pre.style.cssText = 'color:#b3261e;border:1px solid currentColor;border-radius:6px;padding:10px;white-space:pre-wrap;font-size:13px';
    pre.textContent = e instanceof FigError ? `This figure has mistakes:\n${e.message}` : String(e);
    target.replaceChildren(pre);
    return false;
  }
}

export { check, FigError, render, renderDetailed };

if (typeof document !== 'undefined') {
  const auto = !(document.currentScript as HTMLScriptElement | null)?.hasAttribute('data-manual');
  if (auto) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => run());
    else run();
  }
}
