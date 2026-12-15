# Display scenes (M6a)

The OLED shows a **scene**: up to 8 pages, each with a `when` condition. The board shows the **first page whose `when` is true**. If no saved scene exists (or it is invalid), the built-in default scene is used; it draws exactly the screen the controller had before scenes existed.

The web app edits a JSON document and compiles it to a small binary program. The board checks the program again, so a damaged, oversized or malformed program is never applied (the previous screen stays).

## JSON
```json
{ "v": 1, "pages": [
  { "id": "home", "when": "1", "widgets": [
    { "t": "text", "x": 0, "y": 9, "font": "6x10", "text": "Fan {fan.on ? 'on' : 'off'}" },
    { "t": "bar", "x": 92, "y": 1, "w": 32, "h": 9, "value": "battery.pct", "nub": true, "show": "battery.mv >= 2500" }
  ] } ] }
```
Widgets (all optional `show` expression, optional `invert`): `text` (x, y = baseline, font, `align` left/center/right, `text` template), `bar` (frame + fill, `value` 0-100, optional `nub`), `rect` (`fill`), `line`, `icon` (16x16: fan, snowflake, bulb, battery, bluetooth, bolt), `bitmap` (w, h, base64 1-bit data: rows of ceil(w/8) bytes, least significant bit = leftmost pixel, like XBM).
Fonts: 5x7, 6x10, 6x13, 7x13b, 9x15, 10x20, logisoso20, logisoso32.
Text templates: literal text with `{expression}` parts; `{{` and `}}` are literal braces.

## Expressions
Numbers (whole, up to 32767), strings (`'a'` or `"a"`), variables, `+ - * /`, `== != < <= > >=`, `&& || !`, `a ? b : c`, parentheses, and `min max abs pad len clamp`. No loops, no assignments, no user functions, so every expression ends. `+` joins text if either side is text. Division by zero gives 0. Numbers wrap like 32-bit integers. Text values are cut at 47 characters.

Variables: `fan.on fan.speed ac.on ac.temp light.on target target_name battery.pct battery.mv battery.v ble pc last since_action_ms uptime_s banner`. `banner` is 1 while an action or "Show message" banner should show (1.5 s after a key, or N s for a message).

## Limits
8 pages, 24 widgets per page, 64 characters of fixed text per text widget, 32 parts per expression, 2048 bytes in total. The editor shows a live size meter and refuses to send anything over the limits.

## Binary program (little-endian, as built by `web/src/display/scene.ts`, checked by `firmware/desk_controller/scene.h`)
`D5 01 nPages nStrings` | strings `[len][bytes]`... | pages | CRC-16/CCITT-FALSE of everything before it.
Page: `nWidgets`, `whenLen`, `when bytecode` (len 0 = always), widgets.
Widget: `type flags showLen show-bytecode` then the fields of the type (text: `x y font nParts` + parts, each `0 stringIndex` or `1 len bytecode`; bar: `x y w h len bytecode`; rect/line: 4 bytes; icon: `x y iconIndex`; bitmap: `x y w h data`).
Flags: bit0-1 align (1 center, 2 right), bit2 invert, bit3 fill, bit4 nub.
Bytecode is a stack machine: `01 lo hi` push int16, `02 i` push string, `03 i` push variable, then operators `10 + 11 - 12 * 13 / 15 neg 16 not 20 == 21 != 22 < 23 <= 24 > 25 >= 26 && 27 || 30 select 31 min 32 max 33 abs 34 pad 35 len 37 clamp`. Stack depth 8. The bytecode is checked for balance and valid indices before use.

## What is tested where
- Web (vitest): expression evaluator, compiler errors and limits, binary round trip, damaged-program rejection, firmware asset freshness.
- On the board (serial `x`): the same self-test scene (every operator) must render the exact strings the TypeScript machine computed, plus validator rejection of damaged programs and scene save/reset in flash.
- Cannot be tested without the board: how the glyphs actually look (use "Capture device screen"), flash wear, behaviour while BLE and the PC keyboard are both active.
