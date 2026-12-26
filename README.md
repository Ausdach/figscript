# figscript

**Text in, crisp engineering SVG out.**  
Like Mermaid—but built for electrical, control, and systems engineering: **waveforms, timing diagrams, function plots, Bode plots, phasor / `dq` frames, data charts, and block diagrams.**

[![Live Playground](https://img.shields.io/badge/Playground-Try%20Live-257de0)](https://figscript.ausdach.workers.dev/)
[![GitHub Pages](https://img.shields.io/badge/Mirror-GitHub%20Pages-181717)](https://ausdach.github.io/figscript/)
[![Remote MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP-7c3aed)](https://figscript.ausdach.workers.dev/mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

```figscript
figure "RC charging" size=720x420
let tau = 1
axes x = 0..5 "t/τ", y = 0..1.1 "V / V_{in}"
plot 1 - exp(-x/tau) "V_c"
marker (tau, 0.632) "63 % after one τ"
```

![RC charging curve rendered by figscript](docs/images/rc-charging.svg)

**[Open Live Editor →](https://figscript.ausdach.workers.dev/)** · **[Full Syntax Guide](docs/syntax.md)** · **[More Examples](examples/)**

---

## Gallery

| Digital Timing & Handshakes ([`handshake.fig`](examples/handshake.fig)) | Rotating `d-q` Phasor Frame ([`dq-frame.fig`](examples/dq-frame.fig)) |
| :---: | :---: |
| ![Timing diagram](docs/images/handshake.svg) | ![dq-frame phasor diagram](docs/images/dq-frame.svg) |

| Three-Phase Waveforms ([`three-phase.fig`](examples/three-phase.fig)) | Bode Plot ([`bode.fig`](examples/bode.fig)) |
| :---: | :---: |
| ![Three-phase waveforms](docs/images/three-phase.svg) | ![Bode plot](docs/images/bode.svg) |

### Control Block Diagram ([`block-diagram.fig`](examples/block-diagram.fig))

![Current control loop block diagram](docs/images/block-diagram.svg)

---

## Quick Start

### 1. Try Online (No Install)
- **Live Playground:** https://figscript.ausdach.workers.dev/ (mirror: https://ausdach.github.io/figscript/)
- **Direct SVG API:**
  - `GET https://figscript.ausdach.workers.dev/svg?code=axes%20x%20%3D%200..5%0Aplot%20sin(x)`
  - `POST https://figscript.ausdach.workers.dev/svg` with the `.fig` text as the request body
  - Optional query params: `?theme=dark|light` and `?background=transparent|#hex`

### 2. AI Coding Agents (Remote MCP — Zero Install)

`figscript` exposes a hosted **Streamable HTTP MCP server** (with inline MCP App rendering, `render_figure`, and `figure_syntax`) at:

```text
https://figscript.ausdach.workers.dev/mcp
```

#### GitHub Copilot Plugin (VS Code & Copilot CLI)
This repo is an installable GitHub Copilot plugin ([`.github/plugin/plugin.json`](.github/plugin/plugin.json), [`.mcp.json`](.mcp.json), and [`skills/figscript/SKILL.md`](skills/figscript/SKILL.md))—zero local install required:

```sh
copilot plugin install Ausdach/figscript
```

Or add the remote MCP server manually in VS Code (1.109+) via `.vscode/mcp.json` (or **MCP: Open User Configuration**):

```json
{
  "servers": {
    "figscript": {
      "type": "http",
      "url": "https://figscript.ausdach.workers.dev/mcp"
    }
  }
}
```

#### Antigravity Plugin (Skill + Rules + Remote MCP)
The [`plugin/`](plugin/) directory bundles the same skill, agent rules, and hosted MCP server for Antigravity. Copy `plugin/` to `~/.gemini/config/plugins/figscript/` (or `%USERPROFILE%\.gemini\config\plugins\figscript\` on Windows).

#### Offline / Local stdio MCP
Prefer everything offline? Build the repo (`npm ci && npm run build`) and point `.vscode/mcp.json` at `dist/mcp.mjs`:

```json
{
  "servers": {
    "figscript": {
      "type": "stdio",
      "command": "node",
      "args": ["C:/tools/figscript/dist/mcp.mjs"]
    }
  }
}
```

Optionally copy [`copilot/copilot-instructions.md`](copilot/copilot-instructions.md) into `.github/copilot-instructions.md` so Copilot draws figures automatically when explaining signals, timing, or control loops.

### 3. Embed in Any Web Page

```html
<pre class="figscript">
axes x = 0..6.28
plot sin(x) "sine"
</pre>
<script src="https://figscript.ausdach.workers.dev/figscript.min.js"></script>
```

Automatically renders `.figscript` elements, `figscript` Markdown code blocks, and `<script type="text/figscript">` with interactive hover readouts. Use `data-manual` on the script tag to control rendering manually via `figscript.draw(el, text, { theme: 'dark' })`.

### 4. Command Line & Local Server

```sh
node dist/cli.mjs figure.fig              # writes figure.svg
node dist/cli.mjs figure.fig -t dark -w   # dark theme, watch mode
node dist/cli.mjs check docs/*.fig        # validate only
node dist/cli.mjs serve                   # live editor at http://127.0.0.1:8375/
```

### 5. JavaScript / TypeScript Library

```js
import { render, check } from 'figscript';

const svg = render('axes x = 0..5\nplot x^2', { theme: 'light' });
const issues = check('axes x = 0..5\nplto x'); // [{ line: 2, column: 1, message, hint }]
```

---

## Development & Self-Hosting

```sh
npm ci
npm test          # typecheck, build, and run vitest
npm run examples  # render examples/ into out/
```

- **Cloudflare Workers:** [`wrangler.toml`](wrangler.toml) + [`src/app/worker.ts`](src/app/worker.ts) bundle the playground, `/svg` API, and `/mcp` endpoint into a single edge-cached Worker. Deploy your own copy with `npx wrangler deploy`.
- **GitHub Pages:** [`.github/workflows/pages.yml`](.github/workflows/pages.yml) automatically builds and deploys the static playground (`dist/pages/`) on every push to `main`.
- **Architecture:** `src/core` holds the zero-dependency language & renderer (`lexer` → `expr` → `interpret` → `render` / `timing`, with `place` for automatic label placement).

## Known Limits

- No secondary y-axis, 3D plots, heatmaps, or pie charts.
- Text widths are estimated from Arial; very different fonts may shift labels slightly.
- Curves default to 800 samples; for high-frequency signals add `samples=5000`.

## License

[MIT](LICENSE) — see [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt) for licenses of packages bundled in `dist/mcp.mjs`.
