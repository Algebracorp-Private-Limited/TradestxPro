# XChart Pro — Geometric shapes, brushes and arrows (Phase 4.1B.13)

| Part | File |
|---|---|
| Drawing tools | `lib/xchart-pro/tools/shapes.ts` |
| Freehand capture and simplification | `lib/xchart-sdk/drawings/manager.ts`, `simplifyPath` in `lib/xchart-sdk/drawings/geometry.ts` |
| Tests | `tests/xchart-pro-shapes.test.ts` |

These are drawing aids. None of them computes an analytical result, and none is counted as an automatic or analytical tool.

## 1. Coordinate spaces

Every anchor is stored as **time and price**, never as pixels. Each tool declares one of two scale behaviours in the registry:

| Scale | Tools | Meaning |
|---|---|---|
| `price-time` | Rotated rectangle, polyline, path, curve, double curve, brush, highlighter | The shape is defined in bar–price space. Zooming or switching to a log scale moves every point to the same bar and price. |
| `screen-geometry` | Circle, arc, arrow marker, arrow marks | The anchors are bar–price points, but the shape between them is built on screen (a circle stays round at any zoom). |

The tests draw the bar–price shapes on linear, zoomed and log panes and invert every drawn vertex back to (bar, price).

## 2. Shapes

| Tool | Anchors | Construction |
|---|---|---|
| Rotated rectangle | 3 | Parallelogram A, B, C and **D = A + C − B** in bar–price space. When B–C is drawn perpendicular to A–B on screen, it is a rectangle at that zoom; it remains the same parallelogram in bar–price terms when the zoom changes. |
| Circle | 2 | Centre and a point on the circumference; radius = screen distance. |
| Polyline | 3–64 | Open chain; a double click finishes. |
| Path | 3–64 | Polyline with an arrow head on the last segment. A variant; not counted separately. |
| Arc | 3 | Start, end and a third point the arc passes through. The circle through the three screen points is found in closed form; the sweep direction is the one that passes the third point. Collinear anchors draw a straight segment. |
| Curve | 3 | Quadratic Bézier B(t) = (1−t)²·start + 2(1−t)t·control + t²·end, sampled at 49 points in bar–price space. The control point and its guide lines are shown dotted. |
| Double curve | 4 | Cubic Bézier through start, control 1, control 2, end (65 samples). With the controls on opposite sides it draws an S-curve. |

Hand-checked values in the tests: the parallelogram corner, Bézier end points and midpoints (t = ½), the circle through (0,0), (2,0), (1,1) (centre (1,0), radius 1), and the arc direction for an upper and a lower half-circle.

## 3. Brushes (freehand)

**Capture.** While the pointer is pressed, a sample is added whenever the pointer has moved **at least 1.5 px** from the last sample (at most 4,096 raw samples). Samples are stored at **fractional bar positions** (the time is interpolated between bars) and are **not snapped** by the magnet. A press and release without movement creates nothing.

**Simplification.** On release the stroke is simplified with **Ramer–Douglas–Peucker** in screen space at a tolerance of 0.75 px. If more than **512** points remain, the tolerance is multiplied by 1.6 until they fit. The end points are always kept. The tests check, on 100 random paths, that every dropped sample lies within the tolerance of the kept polyline, and that a 5,000-sample zigzag is stored as ≤ 512 points.

**Validation.** A stored brush must have 2–512 points; anything else is rejected on load or `add`.

**Rendering.** Quadratic segments between successive midpoints, with round caps and joins. The highlighter is the same stroke drawn wide (6 × line width, minimum 10 px) at 35% opacity; it is a preset and not counted separately.

Strokes are stored in bar–price space, so a stroke drawn at one zoom stays on the same candles at another zoom; its thickness is in pixels.

## 4. Arrows

| Tool | Anchors | Construction |
|---|---|---|
| Arrow marker | 2 | A filled arrow polygon from tail to tip. The shaft and head scale with the line width; the head is capped at 60% of the length. |
| Arrow mark up / down | 1 | The tip touches the anchor price; the body sits below (up) or above (down). Size follows the *Mark size* setting. The down mark is the up mark mirrored and is not counted separately. |

The arrow marks are visual markers chosen by the user. They are not signals and carry no direction forecast.

## 5. Counting

Counted as manual drawing tools (9): rotated rectangle, circle, polyline, arc, curve, double curve, brush, arrow marker, arrow mark.

Not counted (3): path (a polyline with a head), highlighter (a brush preset), arrow mark down (the up mark mirrored).

## 6. Limitations

- The circle, arc and arrows are screen constructions: after a zoom they keep their screen shape, not their bar–price extent.
- Brush points are interpolated in time between loaded bars; a stroke drawn beyond the last bar extends with the bar step.
- Stroke thickness is in pixels and is not scaled with zoom.
- Shapes have no alerts in this package.
