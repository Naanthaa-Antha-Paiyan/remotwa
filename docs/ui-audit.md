# UI/UX audit and fixes

Scope: the whole configurator (`web/`). No change to the GATT protocol, the config format or any firmware behaviour.
Impact: **H**igh, **M**edium, **L**ow. "Fixed" means changed in this pass and checked in the browser (desktop, dark theme, 375 px phone width) or by type-check/tests. Nothing here was run against the real board.

## Audit (before the fixes)

### Layout / alignment
- **H** The header's status pill shared the CSS class `.chip` with the display editor's token chips, so it was painted accent-blue by the later rule. *Fixed (own class `.status-chip`).*
- **M** Spacing was a mix of 5/6/7/9/10/12/14/18/20 px values. *Fixed: values snapped to a 4/8/16/24/32 scale (`--s1…--s5`), one control height `--ctl`.*
- **M** The sticky "unapplied changes" bar used a hard-coded offset, so it overlapped or left a gap when the header wrapped. *Fixed (header height tracked with a ResizeObserver).*
- **M** Row labels in the key panel had a fixed 84 px width and wrapped ("What the knob does"). *Fixed (min-width, real `<label>`).*
- **L** The key grid already matches the case (row 1 on top, appliance row at the bottom) but nothing said so. *Fixed: caption under the grid.*
- **L** Messages pushed the page down when they appeared. *Fixed: toasts are fixed-position.*

### Visual design
- **H** Control borders were 1.5:1 against the background (WCAG 1.4.11 asks 3:1). *Fixed (`--control-border`, 3.1:1 light, dark equivalent).*
- **H** Warning text (`#c27a06`) was 3.5:1 on white; danger `#d33a3a` was 4.3:1 on the tinted surface. *Fixed (4.5:1 or better; checked by calculation).*
- **M** Dark/light followed the OS only. *Fixed: Auto / Light / Dark toggle, remembered.*
- **M** The red key's "pressed" state was white on `#e5484d` (3.9:1). *Fixed (darker red in light theme).*
- **M** Selected key relied on a blue ring only. *Fixed: also a dot marker.*
- **L** Unsaved changes were visible only in the sticky bar. *Fixed: dot on the Display tab, "•" in the page title.*

### Usability
- **H** Revert discarded edits with no confirmation and no way back. *Fixed: confirm dialog + Undo.*
- **H** No undo/redo for key, macro and settings edits. *Fixed: Undo/Redo buttons, Ctrl+Z / Ctrl+Y (ignored while typing in a field). Rapid edits of one field merge into one step; 100 steps kept.*
- **H** Leaving the page with unapplied changes lost them silently. *Fixed: browser leave-page warning.*
- **H** Picking an action meant scanning a 40-item native dropdown; the shortcut key list had ~100 entries. *Fixed: searchable, grouped picker with keyboard navigation (also finds media keys by name, e.g. "volume").*
- **M** Connection lost showed only a muted line. *Fixed: "Connection lost" banner with a Reconnect button, "Reconnecting… attempt n of 5" banner, Error state on the status pill.*
- **M** Firmware version and battery were only on the Device tab and the firmware was never requested automatically. *Fixed: header shows device name, firmware and battery when connected; firmware is asked for on connect.*
- **M** Nothing explained the browser's pairing picker. *Fixed: "What happens when I click Connect?" in the empty state.*
- **M** Reset to defaults was hidden in a menu. *Fixed: also on the Device tab ("Device actions"), with a confirmation that says what is replaced.*
- **M** Importing a file silently replaced unapplied edits. *Fixed: confirm, and Undo restores them.*
- **M** Widget slots could not be reordered. *Fixed: drag and drop plus up/down buttons.*
- **L** Unsupported-browser message was one sentence. *Fixed: says what to open and what still works.*

### Accessibility
- **H** Every action picker had the same accessible name ("action"). *Fixed: names like "Bottom 1 short press".*
- **M** Tabs lacked arrow-key navigation, panel association and roving tab order. *Fixed (WAI-ARIA tabs pattern, `role=tabpanel`, skip link).*
- **M** The More menu had no arrow-key navigation and did not return focus. *Fixed.*
- **M** Touch targets were 32–34 px. *Fixed: 44 px on touch screens (`pointer: coarse`).*
- **M** Key grid could not be walked with the arrow keys. *Fixed.*
- **M** Status changes announced inconsistently. *Fixed: status pill is a polite live region; errors use `role=alert`; log is `role=log` and focusable.*
- **L** `prefers-reduced-motion` covered only the status dot. *Fixed: all animation and transitions.*
- **L** No forced-colours rule for the selected key. *Fixed.*

### Responsiveness
- **M** Header wrapped to three uneven rows on phones. *Fixed: brand + buttons on one row, status below.*
- **L** Selected-key marker overlapped the label on phone-size keys. *Fixed (smaller marker).*
- No horizontal page scrolling found at 375 px (only the tab strip scrolls, by design).

### Feedback / states
- **M** Success/error banners appeared inline and moved the layout. *Fixed: toasts; errors stay until dismissed, success fades after 6 s.*
- **L** Busy buttons gave no state to assistive tech. *Fixed: `aria-busy`.*
- Already fine: progress for animation upload, disabled controls while disconnected, "Applying…" label, display live-apply states.

### Performance
- **M** `App` subscribed to the whole store, so every key/knob notification re-rendered the entire app. *Fixed: narrow, shallow-compared selectors.*
- **L** The Keys tab re-rendered every 100 ms forever. *Fixed: 100 ms only while the knob flash shows, 1 s while "seconds ago" is displayed, otherwise no timer.*

## Not changed on purpose
- **Code editor (advanced mode).** Your earlier decision was to drop Monaco; the Display tab keeps a **JSON** view with inline error messages and a lock while it is invalid. A full code editor is not added.
- **Auto-reconnect.** Chrome cannot reconnect silently without a flag; the Reconnect button opens the browser picker (a click is mandatory there).
- **Display editor internals** (canvas, inspector, pages) were reviewed visually only for overflow and kept as they are.
- IR "device library": the app has a fixed library (fan, AC, light, PC, screen, widgets, macro). Learning new IR codes needs the receiver and is a later milestone.

## Manual test checklist (real board)

Connection
1. Open http://localhost:5173 in Chrome/Edge. Before connecting: status "Not connected", Connect enabled, "What happens when I click Connect?" opens.
2. Connect → pick remotwa → Pair. Status "Connected"; header shows `remotwa · fw 0.6.0 · battery NN%`.
3. Switch the board off. Within a few seconds: "Reconnecting… attempt n of 5", then "Connection lost" banner with Reconnect. Switch on, press Reconnect, pair again: edits you made meanwhile are still there.

Editing, undo, apply
4. Keys & knob: click Bottom 1. Press a physical key; with "Select the key I press on the device" ticked, the selection follows it. Keys light while held; the knob flashes on turns.
5. Short press → search "volume" → Media key → Volume up. "1 unapplied change" bar appears; Display tab dot is *not* shown.
6. Ctrl+Z undoes it, Ctrl+Y redoes it. The ↶ ↷ buttons do the same. Type in a number field: undo is native there, not ours.
7. Try to reload the tab with a change pending: the browser asks before leaving.
8. Revert → dialog → Cancel keeps the edit; Discard goes back to the device's values; Undo brings them back.
9. Apply to device: "Applying…", then "Applied and saved on the device". Reload the page and reconnect; the change is still there.
10. More → Export JSON, change something, Import JSON: dialog warns it replaces unapplied edits. Import a broken file: the toast says what is wrong.
11. Device tab → Reset to defaults…: dialog; Cancel does nothing; Reset restores the factory keys.

Pickers and keyboard
12. Tab to a picker, press Enter or Down: search box opens. Type, Down/Up, Enter to pick, Esc to cancel (focus returns to the button).
13. Arrow keys on the key grid move between keys; Tab goes on to the next control. Left/Right on the tab strip moves between tabs.

Display and widgets
14. Display → Simple: pick a look; the preview is sharp (no blur). Widgets card: drag Slot 3 above Slot 1; ↑ ↓ buttons also reorder. Apply, press a "Cycle my widgets" key: order follows the slots.
15. Animation card: paste a `.h` file, preview plays, Send to the board shows progress.

Appearance
16. Theme button cycles Auto → Light → Dark; the choice survives a reload.
17. Narrow the window to ~375 px (or open on an Android phone): no sideways page scroll; buttons are at least 44 px tall on a touch screen; the keys stay square.
18. Operating-system "reduce motion" on: the status dot stops pulsing, keys do not shrink on press.
