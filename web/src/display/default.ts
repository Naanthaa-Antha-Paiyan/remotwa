// The built-in default scene: what the board shows out of the box and after "Reset to default".
import type { Page, Scene } from './scene';

/** The big flash after a key press ("fan ON"). Off by default (the status line on the home page shows the same text); looks can turn it on. */
export const BANNER_PAGES: Page[] = [
  { id: 'banner', when: 'banner && len(last) <= 12', widgets: [
    { t: 'rect', x: 0, y: 0, w: 128, h: 64, fill: true },
    { t: 'text', x: 64, y: 38, font: '10x20', align: 'center', invert: true, text: '{last}' },
  ] },
  { id: 'banner-long', when: 'banner && len(last) > 12', widgets: [
    { t: 'rect', x: 0, y: 0, w: 128, h: 64, fill: true },
    { t: 'text', x: 64, y: 38, font: '7x13b', align: 'center', invert: true, text: '{last}' },
  ] },
];

// Status ("ready" / last action) on top, the appliance rows in the middle, the battery at the bottom.
// Order matters: presets.ts picks these widgets by index (last action, fan, AC, light, battery text, battery bar).
/** Legacy row-based home page (kept for the Classic look). */
export const HOME_PAGE: Page = { id: 'home', when: '1', widgets: [
  { t: 'text', x: 0, y: 9, font: '5x7', text: "{last == '' ? 'ready' : last}" },
  { t: 'text', x: 0, y: 24, font: '6x10', text: "{(target == 1 ? '>' : ' ') + 'Fan   ' + (fan.on ? 'on  spd ' + fan.speed : 'off')}" },
  { t: 'text', x: 0, y: 36, font: '6x10', text: "{(target == 2 ? '>' : ' ') + 'AC    ' + (ac.on ? 'on  ' + ac.temp + 'C' : 'off')}" },
  { t: 'text', x: 0, y: 48, font: '6x10', text: "{(target == 3 ? '>' : ' ') + 'Light ' + (light.on ? 'on' : 'off')}" },
  { t: 'text', x: 0, y: 62, font: '6x10', text: "{battery.mv < 2500 ? 'USB / no battery' : battery.v + 'V ' + battery.pct + '%'}" },
  { t: 'bar', x: 92, y: 54, w: 32, h: 9, value: 'battery.pct', nub: true, show: 'battery.mv >= 2500' },
] };

/** Legacy text-list scene without banner pages (used by the Classic preset). */
export const CLASSIC_SCENE: Scene = { v: 1, pages: [HOME_PAGE] };
export const CLASSIC_BANNER_SCENE: Scene = { v: 1, pages: [...BANNER_PAGES, HOME_PAGE] };

const BT_OFF_ART = [
  '.......#........',
  '.##....##.......',
  '..##...#.#......',
  '...##..#..#.....',
  '....##.#.#......',
  '.....##.#.......',
  '......##........',
  '.......##.......',
  '.....#..##......',
  '....#..#.##.....',
  '.......#..##....',
  '.......##..##...',
  '.......#....##..',
  '................',
  '................',
  '................',
];
const packXbm = (art: string[]): string => {
  const bytes: number[] = [];
  for (const row of art) for (let b = 0; b < 2; b++) {
    let v = 0; for (let k = 0; k < 8; k++) if (row[b * 8 + k] === '#') v |= 1 << k;
    bytes.push(v);
  }
  return btoa(String.fromCharCode(...bytes));
};
const BT_OFF_DATA = packXbm(BT_OFF_ART);

const bentoTile = (x: number, title: string, onExpr: string, offText: string, onText: string): Page['widgets'] => {
  const cx = x + 11, offExpr = `!${onExpr}`;
  return [
    { t: 'rect', x, y: 4, w: 23, h: 28, r: 3, show: offExpr },
    { t: 'rect', x, y: 4, w: 23, h: 28, r: 3, fill: true, show: onExpr },
    { t: 'text', x: cx, y: 17, font: '7x13b', align: 'center', text: title, show: offExpr },
    { t: 'text', x: cx, y: 17, font: '7x13b', align: 'center', text: title, invert: true, show: onExpr },
    { t: 'text', x: cx, y: 28, font: '5x7', align: 'center', text: offText, show: offExpr },
    { t: 'text', x: cx, y: 28, font: '5x7', align: 'center', text: onText, invert: true, show: onExpr },
  ];
};

/** Bento grid home page: devices box (Fan/AC/Light tiles), battery box, Bluetooth status box, and Ready/last action box. */
export const BENTO_PAGE: Page = { id: 'home', when: '1', widgets: [
  // Top-left devices card containing three rounded tiles (Fan, AC, Light)
  { t: 'rect', x: 0, y: 0, w: 85, h: 36, r: 4 },
  ...bentoTile(4, 'F', 'fan.on', 'off', '{fan.speed}'),
  ...bentoTile(31, 'AC', 'ac.on', 'off', "{ac.temp + 'C'}"),
  ...bentoTile(58, 'LT', 'light.on', 'off', 'on'),
  // Top-right battery card
  { t: 'rect', x: 89, y: 0, w: 39, h: 36, r: 4 },
  { t: 'bar', x: 98, y: 8, w: 19, h: 9, r: 2, value: 'battery.pct', nub: true, show: 'battery.mv >= 2500' },
  { t: 'text', x: 108, y: 28, font: '5x7', align: 'center', text: "{battery.mv < 2500 ? 'USB' : battery.pct + '%'}" },
  // Bottom-left Bluetooth card (bold crossed-out icon when disconnected)
  { t: 'rect', x: 0, y: 40, w: 28, h: 24, r: 4 },
  { t: 'icon', x: 7, y: 46, name: 'bluetooth', show: 'ble' },
  { t: 'bitmap', x: 7, y: 46, w: 16, h: 16, data: BT_OFF_DATA, show: '!ble' },
  // Bottom-right status card
  { t: 'rect', x: 32, y: 40, w: 96, h: 24, r: 4 },
  { t: 'text', x: 80, y: 55, font: '6x10', align: 'center', text: "{last == '' ? 'Ready' : last}" },
] };

/** The factory screen (Bento grid, no banner). Matches the board's built-in screen across firmware, web app, and desktop app. */
export const FACTORY_SCENE: Scene = { v: 1, pages: [BENTO_PAGE] };
export const BENTO_SCENE: Scene = FACTORY_SCENE;

/** The factory screen plus the banner pages (what the Factory look builds when "Show a message when a key is pressed" is on). */
export const DEFAULT_SCENE: Scene = { v: 1, pages: [...BANNER_PAGES, BENTO_PAGE] };
