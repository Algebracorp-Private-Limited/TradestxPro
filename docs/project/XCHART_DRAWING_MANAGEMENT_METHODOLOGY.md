# XChart Pro — Drawing management (Phase 4.1B.15)

| Part | File |
|---|---|
| Z-order and copy/paste keyboard hooks | `lib/xchart-sdk/drawings/manager.ts` (`reorder`, `order`, `onCopy`, `onPaste`) |
| Clipboard, box zoom range, object-tree grouping, alert list, names | `lib/xchart-pro/management.ts` |
| Drawing name on the persisted instance | `lib/xchart-pro/instance.ts` |
| Terminal wiring (box zoom, clipboard storage, group operations) | `components/chart/pro/use-chart-drawings.ts`, `components/chart/chart-terminal.tsx` |
| Object tree, drawing alerts, properties | `components/chart/pro/drawing-panels.tsx` |
| Tests | `tests/xchart-pro-management.test.ts` |

## 1. What already existed (retained)

From B.03–B.04: the object tree with select, show/hide, lock and delete; per-drawing timeframe visibility; style templates (save / apply / reset); lock all, hide all, delete all unlocked; duplicate (Ctrl+D); undo/redo; in-chart drawing alerts with a per-drawing switch. These are unchanged.

## 2. Added in B.15

| Feature | Behaviour |
|---|---|
| Rename | A drawing can be given a name (≤ 64 characters, control characters removed). The tree shows the name or, if none, the tool name. Double-click or ✎ to rename; also editable in Drawing properties. Stored on the drawing instance and validated on load and import. |
| Z-order | Bring to front, bring forward, send backward, send to back (properties buttons; Ctrl+], Ctrl+[, with Shift for front/back). Later drawings are drawn on top **and** hit first. Each change is one undo step; undoing a pure reorder still triggers a save. The order is persisted as `layerOrder`. |
| Groups | A drawing can be put in a named group (Drawing properties → Group, with existing names suggested). The tree lists a group's members together at the position of its top-most member, with show/hide, lock/unlock and delete-unlocked for the whole group as **one** undo step. |
| Copy / paste | Ctrl/Cmd+C copies the selected drawing; Ctrl/Cmd+V pastes (also Copy / Paste buttons). The clipboard is kept in this browser's storage, so it works across charts and tabs. Pasted drawings get new ids, are unlocked and visible, and keep their time/price anchors, style, text, name, group and timeframe visibility. Owner, chart and alert state are never copied. |
| Box zoom | The Box zoom control arms a one-shot mode: drag a rectangle on the price pane and the view zooms to its bars and prices (the price scale switches to manual). Esc cancels. Reset zoom restores auto-scale. |
| Drawing alerts | The object-tree panel lists every drawing with an alert configured: enabled first, then most recently triggered, with its last trigger time, an on/off switch, removal and a link to its properties. The Alerts menu opens it. |

## 3. Clipboard safety

The clipboard is treated as untrusted (another tab or a user could have edited it):

- at most 200 kB and 50 drawings;
- the envelope must have the expected format and version;
- each drawing is validated by the engine's own validator (known tool, point count, finite values, colours, style ranges); invalid entries are skipped and counted;
- names are cleaned, oversized group names and invalid timeframes are dropped;
- pasting onto another instrument is allowed (it can be useful for related contracts) but the anchors keep their times and prices, and the notice says so explicitly.

## 4. Box zoom maths

For corners (i₁, p₁) and (i₂, p₂): bars from min(i) to max(i), prices from min(p) to max(p). A box narrower than 3 bars, or flatter than 0.01% of its price, is treated as an accidental click and ignored.

## 5. Alerts: scope

Alerts are evaluated **in the open chart tab** on each new completed bar, comparing closes (not intrabar wicks), as in B.04. B.15 adds their management. Delivery outside the tab (Telegram, e-mail, push) and server-side evaluation need persisted drawings on the server (B.16) and an evaluation job; they are not part of this package.

## 6. Counting

B.15 adds no drawing tools and no analytical tools.

## 7. Limitations

- Copy/paste uses this browser's storage, not the operating-system clipboard.
- Groups are one level deep.
- Box zoom works on the main price pane.
- Alerts notify only inside the open chart tab.
