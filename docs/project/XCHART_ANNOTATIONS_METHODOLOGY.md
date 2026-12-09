# XChart Pro — Annotations, icons and emojis (Phase 4.1B.14)

| Part | File |
|---|---|
| Drawing tools | `lib/xchart-pro/tools/annotations.ts` |
| Style validation (`icon`) | `lib/xchart-sdk/drawings/manager.ts` |
| Style panel (multi-line text, icon and emoji pickers) | `components/chart/pro/drawing-panels.tsx` |
| Tests | `tests/xchart-pro-annotations.test.ts` |

Annotations are user content. They compute nothing and are not counted as analytical tools.

## 1. Safety

- All text is drawn with canvas `fillText`. It is never parsed as HTML or executed. The tests draw `<script>` text and check that it appears literally.
- The engine limits text to 500 characters on every `add`, `update` and `load`.
- The icon name is a style key validated as lower-case letters, digits and hyphens (≤ 32). An unknown name (for example from a newer client) draws a neutral square, never a guess.
- The emoji tool accepts one emoji only; anything else falls back to ⭐ when drawn, and the panel refuses it on input.

## 2. Tools

| Tool | Anchors | Construction |
|---|---|---|
| Note | 1 | A pin at the anchor and a text box above-right of it. |
| Price note | 2 | A leader line from anchor A to a label at B. The label's first line is **A's price** (formatted by the chart), then the optional text. |
| Comment | 1 | A speech bubble whose tail tip is exactly the anchor. |
| Signpost | 1 | Attached to the anchor's **bar**: the post starts at the bar's **high** when the anchor price is at or above the bar's midpoint, otherwise at its **low**, and runs 40 px to a sign with the text. Off the loaded bars it starts at the anchor price. |
| Flag mark | 1 | A pole standing on the anchor with a pennant; optional text beside it. |
| Icon | 1 | One icon from an original 24-icon set, sized by *Mark size*. Icon choices are options of one tool, not separate tools. |
| Emoji | 1 | One Unicode emoji drawn with the system emoji font. |

## 3. Text layout

Boxes wrap text greedily to a fixed width (220 px for notes and comments, 160 px for signposts):

1. Explicit newlines start a new line.
2. Words are added while the line fits; a word longer than the width is broken by character.
3. At most 8 lines are shown (4 for price notes, 3 for signposts). When text is cut, the last line ends with an ellipsis that also fits the width.

Tested by hand and on 300 random texts: no line is wider than the box, at most N lines appear, and the shown text is the original text in order (or a prefix of it when cut).

## 4. Icon set

The 24 icons are original, drawn for this project as short path strings on a 16 × 16 grid using only `M`, `L`, `Q`, `C` and `Z` commands. They are replayed with canvas path calls; no font, image file or third-party icon set is used. The tests parse every icon and check that every coordinate is inside the grid, and that other commands are refused.

## 5. Emoji

An emoji is accepted when it is either a flag (two regional indicator symbols) or a sequence of at most 8 code points containing a pictographic character and otherwise only pictographic characters, skin-tone modifiers, zero-width joiners, variation selectors or keycap parts. The panel offers a palette of 20 common emojis and a field for any other. How an emoji looks depends on the viewer's system font.

## 6. Counting

Counted as manual drawing tools (7): note, price note, comment, signpost, flag mark, icon, emoji. Icons in the set and emojis in the palette are not counted.

## 7. Limitations

- Boxes have a fixed width; very long notes are cut with an ellipsis on the chart (the full text stays in the drawing and the panel).
- Box sizes are in pixels; they do not scale with zoom.
- Emoji rendering depends on the operating system's emoji font.
- Annotations have no alerts.
