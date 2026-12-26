---
name: figscript
description: Draw engineering SVG figures (waveforms, timing diagrams, function/Bode plots, phasors, data charts, and block diagrams) using the figscript language and the figscript MCP server. Use whenever a technical diagram explains better than words or ASCII art.
---

# figscript

Use the `render_figure` MCP tool to render engineering figures inline, and `figure_syntax` when you need the full language reference.

## Quick Syntax Reference

One command per line. Text uses double quotes, `#` starts a comment, `{expr}` inside text inserts a value (`{x:.2}` = 2 decimals), `x_d` and `V_{in}` are subscripts, `\n` breaks a line. Multiplication needs `*`. First open a panel (`axes`, `timing`, `phasor`, or `canvas`); several panels stack, or use `layout 1x2`.

### Plots (`axes`)
Trigonometry uses radians unless `angles deg`:

```figscript
figure "Three phases" size=800x400
angles deg
let A = 0.9
axes "Phase voltages" phi = 0..360 step 60 "Angle (°)", y = -1.2..1.2 "u (normalized)"
plot u1 = A*cos(phi) "u_1"
plot u2 = A*cos(phi-120) "u_2" dashed
hline 1 "limit" color=red
marker (xmax(u2), ymax(u2)) "peak"
span xmax(u1) -> xmax(u2) at 1.1 "120°"
fill u1, 0 where u1 > 0.5 color=blue
```

Also: `step`, `scatter [xs], [ys]`; `bar ["A","B"], [3,5]`; `vline 2`; `band x = 1..2 "zone"`; `arrow (1,2) -> (3,4) "text"`; `text (1,2) "text"`; `axes f = 1..1000 log`. A range is needed to plot a formula. Functions: `let f(t) = t < 1 ? 0 : 1`. Helpers: `square`, `pulse`, `triangle`, `sawtooth`, `clamp`, `mod`, `exp`, `sqrt`.

Loops use separate lines:
```figscript
for k = 1..3
  plot sin(k*x) "k = {k}"
end
```

### Timing Diagrams (`timing`)
One wave character per cycle: `p` `n` clock, `P` `N` clock with arrow, `0` `1`, `x` unknown, `z` high-Z, `=` or `3..9` data block, `.` continue, `|` gap:

```figscript
timing "Handshake" period=10 unit=ns
signal clk "P......."
signal req "01...0.." nodes ".a...b.."
signal data "x..=..x." ["D0"]
signal irq 0:0 2.5:1 6.2:0
edge a ~> irq@2.5 "t_{resp}"
span a -> b "40 ns"
```

### Phasors (`phasor`)
Angles in degrees, counter-clockwise; `zero=up` puts 0° at the top:

```figscript
phasor "Field-oriented control" zero=up
axis a "Phase a" at 0
frame d, q at 40
vector i = (0.8, 0.4) in d, q "i_s" components
vector v = 0.9 at 120 "v"
project i onto a "i_a"
angle 0 -> 40 "φ"
```

### Block Diagrams / Canvas (`canvas`)
Free drawing, y goes up:

```figscript
canvas x = 0..10, y = 0..4
rect (1,1) -> (4,3) "Controller" fill=blue
arrow (4,2) -> (6,2) "u"
circle (8,2) r=1 "M"
```

### Common Options
`color=blue|orange|teal|yellow|pink|green|violet|red|gray|#hex`, `width=3`, `dashed`, `dotted`, `opacity=0.5`, `pos=n|ne|e|se|s|sw|w|nw` (label side; normally automatic).
