# Display editor (M6b)

## Simple mode (default)
Open the **Display** tab. Pick a **look** (Factory, Overview, Big, Minimal, Name tag), change a few plain options (which rows to show, letter size, your own words, show the battery, show a message when a key is pressed) and watch the preview. With the board connected the change appears on the OLED a moment later (not saved); press **Save on device** to keep it. Each look builds an ordinary scene, so it is the same data as the Advanced editor and JSON view. If you change the layout in Advanced, Simple mode shows it as a "custom layout" and asks before a look replaces it.

Since app version 1.5.0 this is the only mode: the Advanced layout editor and the JSON view were removed. The rest of this page describes the old Advanced editor and is kept only as history of the scene format.

Open the **Display** tab. It works without a board; your layout is kept on this computer (browser storage) even if you disconnect or reload.

## Layout
- **Pages** (left): the board shows the first page, top to bottom, whose condition is true. Drag pages (or use the arrows) to change the priority. The “showing now” badge marks the page the board would show with the current sample values.
- **Screen** (centre): 128×64 preview at 4× to 8×, optional pixel grid and 4 px snap. Click to select, Shift+click for several, drag to move, drag the orange corner handle to resize bars, boxes and lines. Arrow keys move by 1 px (Shift: 8). Ctrl+Z / Ctrl+Y undo and redo, Ctrl+D duplicate, Ctrl+C / Ctrl+V copy and paste, Ctrl+A select all, Delete removes. Hovering shows an item's outline.
- **Inspector** (right): fields of the selected item. With several selected it offers align left / centre / right / top / middle / bottom, duplicate, copy to another page, delete. With nothing selected it edits the page (name and “Show this page” condition).
- **Sample values**: fake fan / AC / light / battery / button-pressed values (with presets) so you can see every state without the board. “Use the board's values” copies the live state.

## Text with live values
A text item is a row of plain text boxes and blue **value chips** (“Fan speed”, “Battery %”…). “+ live value…” adds one. A chip can also hold a custom expression. No `{}` typing needed.

## Show when
Page and item conditions use a builder: always / something is on / a value compares (is, is not, less than, at most, more than, at least) / “for N seconds after a button press”. “Edit as expression” shows the raw expression; conditions too complex for the builder open that way automatically.

## Try, save, revert
- “Show changes on the board while I edit” sends every **valid** scene (after a short pause). The status line says **Previewing on device (not saved)**. Unplugging the board returns it to the last saved scene.
- **Save on device** stores it; **Revert to last saved** restores the saved scene (here and on the board). “Last saved” is what this computer saved last; if you saved from another computer it may differ.
- An invalid or oversized scene is never sent. Problems are listed in plain words with the field they belong to; widgets that spill off the screen get a warning.
- **Capture device screen** shows the real OLED next to the preview and counts differing pixels (the preview's letter shapes are approximate).
- Size meter: bytes of 2048, pages of 8, widgets per page of 24.

## Starters and import/export
Templates: Default (identical to the factory screen), Status overview, Big current appliance, Minimal, Calibration. “Reset to default” asks first. Export / Import JSON in the toolbar.

## Drawings and images
- **Drawing**: a pixel grid for icons up to 32×32 (click and drag to paint).
- **Image…**: converts a picture to 1 bit (brightness cut-off or dither, invert, max width). Every image counts against the 2048-byte budget (a 64×32 image is about 256 bytes).
- Built-in icons: fan, snowflake, bulb, battery, bluetooth, bolt.

## JSON view
The JSON tab edits the same scene. If the text is not valid, the visual editor pauses (“Fix the JSON to continue”) and the board and preview keep the last valid scene.

## Not covered by automatic tests
Pointer interactions were checked by hand in a browser (drag, undo); touch input, drag-reordering of pages with a mouse, and the file pickers need a manual try. Glyph shapes can only be judged against a capture from the real screen.
