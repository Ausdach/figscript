# figscript

Text in, SVG figure out. Like Mermaid, but for engineering figures: waveforms, timing diagrams, function plots, data charts, phasors and block diagrams.

```figscript
figure "RC charging" size=720x420
let tau = 1
axes x = 0..5 "t/τ", y = 0..1.1 "V / V_{in}"
plot 1 - exp(-x/tau) "V_c"
marker (tau, 0.632) "63 % after one τ"
```

The language is described in [docs/syntax.md](docs/syntax.md); [examples](examples) has complete figures.

## What is in the box

| File | Use |
|---|---|
| `dist/mcp.mjs` | MCP server that shows figures inline in GitHub Copilot Chat |
| `dist/figscript.min.js` | One script tag for web pages |
| `dist/cli.mjs` | Command line and HTTP server with a live editor |
| `dist/figscript.mjs`, `dist/figscript.cjs` | Library for Node.js and bundlers, with types |

Each file works on its own. Nothing is downloaded at run time. The command line and the MCP server need Node.js 20 or later.

## GitHub Copilot in VS Code

You need VS Code 1.109 or later.

1. Put this folder somewhere permanent, for example `C:/tools/figscript`.
2. Create `.vscode/mcp.json` in your project (a copy is in `copilot/mcp.json`) and set the path:

   ```json
   {
     "servers": {
       "figscript": { "type": "stdio", "command": "node", "args": ["C:/tools/figscript/dist/mcp.mjs"] }
     }
   }
   ```

   For all projects, run **MCP: Open User Configuration** from the Command Palette and add the same entry.
3. Start the server with the **Start** link above the entry, and trust it when VS Code asks.
4. Optional: copy the text of `copilot/copilot-instructions.md` into `.github/copilot-instructions.md`, so Copilot draws without being asked.
5. In agent mode, try: *Draw an SPI transfer of 0xA5 with the chip select setup time marked.*

If Copilot writes a figure with a mistake, the tool returns the line, the reason and a suggestion, so it can correct itself.

## Web page

```html
<pre class="figscript">
axes x = 0..6.28
plot sin(x) "sine"
</pre>
<script src="figscript.min.js"></script>
```

It draws every `.figscript` element, every `figscript` code block of a Markdown renderer, and every `<script type="text/figscript">`. For text added later, call `figscript.run()`. With `data-manual` on the script tag nothing starts by itself; use `figscript.draw(element, text, { theme: 'dark' })`.

## Command line

```sh
node dist/cli.mjs figure.fig              # writes figure.svg
node dist/cli.mjs figure.fig -t dark -w   # dark theme, draw again on every change
node dist/cli.mjs check docs/*.fig        # list mistakes only
node dist/cli.mjs serve                   # live editor at http://127.0.0.1:8375/
```

After `npm install -g figscript-0.1.0.tgz` the commands are `figscript` and `figscript-mcp`.

## HTTP server

| Request | Answer |
|---|---|
| `POST /svg` with the figure text as body | SVG, or status 422 with `{"issues": [...]}` |
| `GET /svg?code=...` | The same, for image links |
| `GET /` | Live editor |

Add `?theme=dark` or `?background=transparent` to either. The server accepts connections from your computer only, unless you pass `--host 0.0.0.0`. It has no login, so do that only in a trusted network.

## Library

```js
import { render, check, FigError } from 'figscript';

const svg = render('axes x = 0..5\nplot x^2', { theme: 'light' });
const issues = check('axes x = 0..5\nplto x'); // [{ line: 2, column: 1, message, hint }]
```

## Development

```sh
npm install
npm test          # type check, build, all tests
npm run examples  # draws examples/ into out/ (PNG needs rsvg-convert)
```

The browser tests use an installed Chrome, Chromium or Edge (`CHROME_PATH` sets another one) and are skipped without it.

`src/core` holds the language and the renderer: `lexer` → `expr` → `interpret` (text to scene) → `render` and `timing` (scene to SVG), with `place` choosing free label positions. To add a command, add it to `commands` in `interpret.ts` and describe it in `docs/syntax.md`; a test checks that the guide names every command.

## Known limits

- Charts have no second y axis, 3D, heatmaps or pie charts.
- Text widths are estimated from Arial. With a very different font, labels can sit slightly off.
- Formulas are drawn from 800 samples per curve. For fast signals add `samples=5000`.
