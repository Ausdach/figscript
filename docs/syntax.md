# figscript language reference

A figure is plain text with **one command per line**. Indentation does not matter.

```figscript
figure "RC charging" size=720x420
let tau = 1
axes x = 0..5 "t/τ", y = 0..1.1 "V"
plot 1 - exp(-x/tau) "V_c"
marker (tau, 0.632) "63 %"
```

## Basics

| Item | Rule |
|---|---|
| Comment | `# text` or `// text` |
| Text | Always in double quotes |
| Value in text | `"k = {k}"`, `"{x*2:.3}"` (3 decimals), `\{` for a plain brace |
| Line break in text | `\n` |
| Subscript, superscript | `x_d`, `V_{max}`, `x^2`, `10^{-3}`; `\_` for a plain underscore. `motor_speed` stays as it is |
| Computed subscript | `"x_{{k}}"` |
| Names | Letters of any language, digits, `_`; for example `φ`, `x1` |

### Figure and layout

- `figure "Title" size=900x600 theme=dark`: all parts optional, must come first. `width=900` sets only the width.
- `layout 2x2`: rows x columns. Without it, panels stack in one column.
- `note "text"`: a boxed note below the current panel.
- A panel starts with `axes`, `timing`, `phasor` or `canvas`. All following commands draw into it. Each accepts `height=300`.

### Values, functions and loops

```figscript
let a = 2, list = [1, 4, 9]
let f(t) = t < 1 ? 0 : exp(-(t - 1))
axes x = 0..5
for k = 1..3
  plot k*f(x) "k = {k}"
end
scatter [1..3], a*list/10 "points"
```

- `for k = 0..10 step 2` or `for v in [1, 5, 10]`, closed by `end`. Loops can be nested.
- Operators: `+ - * / % ^`, `< <= > >= == !=`, `and or not`, `condition ? a : b`. Write `2*x`, not `2x`.
- Lists: `[1, 2, 3]`, `[0..10]`, `[0..1 step 0.1]`. Points: `(x, y)`. Arithmetic works on whole lists and points.
- Trigonometry uses radians. `angles deg` switches to degrees for all following lines.

| Group | Functions |
|---|---|
| General | `sqrt exp ln log log10 log2 abs sign floor ceil round pow mod hypot clamp(x, lo, hi)` (`log` and `ln` are natural, like in C and Python; use `log10` for dB) |
| Trigonometry | `sin cos tan asin acos atan atan2 sinh cosh tanh deg rad`. `atan2` always gives radians |
| Waveforms, period 1 | `square(x, duty)` ±1, `pulse(x, duty)` 0/1, `triangle(x)`, `sawtooth(x)` |
| Shapes | `heaviside(x)`, `gauss(x, mean, sigma)` |
| Lists | `min max sum mean len at(list, index)`; the first index is 0 |
| Curves | `xmax(name) ymax(name) xmin(name) ymin(name)`: where a named curve has its extreme, and its value there |
| Points | `polar(r, degrees)`, `mag(p)`, `arg(p)` in degrees |
| Other | `rand()`: 0 to 1, the same sequence on every render |

Constants: `pi`, `tau`, `e`, `inf`, `nan`. A `let` with the same name replaces them.

### Options

They go after the main part, in any order. One text is the label.

| Option | Meaning |
|---|---|
| `color=` | `blue orange teal yellow pink green violet red gray black white`, a CSS color name, `#hex`, or a palette number 1 to 8 |
| `fill=` | Fill color; shapes use it as a light tint. `opacity=1` makes it solid |
| `width=`, `opacity=`, `size=` | Line width; 0 to 1; text or marker size |
| `dashed`, `dotted`, `solid`, `bold`, `boxed` | Line and text style |
| `pos=` | Fixes the label side: `n ne e se s sw w nw c`. Without it, a free place is chosen |
| `dx=`, `dy=` | Moves a label by pixels |

## axes: plots and charts

`axes "Title" x = 0..10 step 2 "x label", y = -1..1 "y label"`

- The names are yours: `axes t = 0..5, u = 0..12`. The first name is the variable in formulas.
- Ranges are optional: `axes x "Time", y "Value"`. A formula needs an x range; data does not.
- After a range: `step 60`, `ticks [0, 1, 5]`, `log`, a label. At the end: `equal` (same scale on both axes), `nogrid`.

| Command | Draws |
|---|---|
| `plot expr "label"` | A formula. `for 0..3` limits it, `samples=2000` refines it |
| `plot name = expr` | The same, and names the curve for `xmax(name)`, `name(2)` or use in later formulas |
| `plot xs, ys` / `plot [(0, 1), (1, 3)]` | Data as a line; `dots` adds markers |
| `plot (cos(t), sin(t)) for t = 0..6.3` | A parametric curve |
| `step ...` | Like `plot`, but holds each value until the next |
| `scatter xs, ys` | Points |
| `bar ["A", "B"], [3, 5]` | Bars; repeat the command for grouped bars. `w=0.5` sets the width |
| `fill top, bottom for a..b where condition` | An area; `bottom` is 0 when left out |
| `hline 1`, `hline ±1`, `vline 2` | Lines across the plot |
| `band x = 1..2 "zone"` | A shaded range; use the name of either axis |
| `span a -> b at y "label"` | A horizontal dimension arrow |
| `legend top-left` | `none top top-left top-right bottom-left bottom-right`; default `top`, outside the plot |

```figscript
axes "Threshold" t = 0..10 "t (ms)", u = 0..5 "U (V)"
plot u1 = 4*(1 - exp(-t/2)) "sensor"
hline 3 "limit" color=red
fill u1, 3 where u1 > 3 color=red
band t = 0..1 "blank"
arrow (7, 1.5) -> (3, 2.9) "crossing"
legend bottom-right
```

## Shapes

These work in `axes`, `canvas` and `phasor`, in the units of the panel.

| Command | Example |
|---|---|
| `line`, `arrow` | `arrow (0, 0) -> (2, 1) "label"`; add more `-> (x, y)` for corners; `<->` points both ways |
| `path`, `polygon` | `polygon [(0, 0), (1, 2), (2, 0)] fill=green` |
| `rect` | `rect (0, 0) -> (3, 2) "CPU"` or `rect (0, 0) w=3 h=2` |
| `circle` | `circle (1, 1) r=0.5 "Σ"` |
| `arc` | `arc (0, 0) r=1 from=0 to=90 arrow "θ"` |
| `text`, `marker` | `text (1, 2) "note" boxed`, `marker (1, 2) "P"` |

## canvas: free drawing

`canvas "Title" x = 0..10, y = 0..5`: y goes up and both axes use the same scale. Without ranges, the panel fits its content.

```figscript
canvas x = 0..10, y = 0..3
rect (0.5, 1) -> (3, 2.5) "Sensor" fill=blue
rect (6, 1) -> (9, 2.5) "ECU" fill=green
arrow (3, 1.75) -> (6, 1.75) "CAN"
span (0.5, 0.5) -> (9, 0.5) "2 m"
```

## phasor: vectors and rotating frames

`phasor "Title" zero=up radius=1 nocircle`: angles are in degrees, counter-clockwise. `zero=up` puts 0° at the top, `zero=right` (default) puts it on the right.

| Command | Draws |
|---|---|
| `axis a "Phase a" at 120` | A direction; `a` becomes a unit vector |
| `frame d, q at 40 "d-axis", "q-axis"` | Two axes 90° apart |
| `vector i = (0.8, 0.4) in d, q "label"` | A vector given in a frame; `components` adds the dashed parts |
| `vector v = 0.9 at 120` | A vector by length and angle |
| `vector s = i + v from i` | Vector arithmetic; `from` moves the start |
| `project i onto a "i_a"` | The projection on an axis |
| `angle 0 -> 40 "φ" r=0.4` | An angle arc; ends are degrees or vectors |

```figscript
phasor zero=right
vector u = 1 at 0 "U"
vector r = 0.7 at -30 "R·I"
vector x = u - r "jX·I" from r color=teal
angle u -> r "φ"
```

## timing: digital signals

`timing "Title" period=10 unit=ns`: `period`, `unit` or `ticks` shows the time scale.

`signal name "wave"` has one character per cycle:

| Character | Meaning |
|---|---|
| `p` `n` | Clock, starting high or low |
| `P` `N` | The same with an arrow on the active edge |
| `0` `1` (`l` `h`) | Low, high. `L` `H` add an arrow; `d` `u` are weak (dashed) |
| `x` `z` | Unknown, high impedance |
| `=` or `2` to `9` | Data block; the numbers change its color |
| `.` | Continue the previous state |
| `\|` | Continue, with a gap mark |

- `signal data "x.=.=." ["A", "B"]`: texts for the data blocks, in order.
- `signal req "0.1..0" nodes "..a..b"`: names moments for `edge` and `span`.
- `signal clk "p..." phase=0.25`: shifts the wave by a part of a cycle.
- `signal irq 0:0 1.3:1 3.7:0`: changes at any time, in cycles. Values are `0 1 x z` or a text for a data block.
- `edge a ~> b "label"`: arrow between moments. `->` straight, `~>` curved, `<->` and `<~>` both ways. `irq@1.3` is a moment on a signal.
- `span a -> b "label"`: a measured time below the signals. Ends can be nodes, `signal@time` or plain times.
- `section "Name"` adds a heading, `gap` adds space.

```figscript
timing "SPI transfer" period=125 unit=ns
signal CS "10......1" nodes ".a......b"
signal SCK "0.pppppp0"
signal MOSI "x.======x" ["D5", "D4", "D3", "D2", "D1", "D0"]
section "Response"
signal IRQ 0:0 8.4:1
edge b ~> IRQ@8.4 "t_{irq}"
span a -> b "t_{CS}"
```

## Limits

Up to 200,000 characters, 20,000 executed statements and 400,000 points. A figure cannot read files, use the network or run other code.
