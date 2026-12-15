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
export const HOME_PAGE: Page = { id: 'home', when: '1', widgets: [
  { t: 'text', x: 0, y: 9, font: '5x7', text: "{last == '' ? 'ready' : last}" },
  { t: 'text', x: 0, y: 24, font: '6x10', text: "{(target == 1 ? '>' : ' ') + 'Fan   ' + (fan.on ? 'on  spd ' + fan.speed : 'off')}" },
  { t: 'text', x: 0, y: 36, font: '6x10', text: "{(target == 2 ? '>' : ' ') + 'AC    ' + (ac.on ? 'on  ' + ac.temp + 'C' : 'off')}" },
  { t: 'text', x: 0, y: 48, font: '6x10', text: "{(target == 3 ? '>' : ' ') + 'Light ' + (light.on ? 'on' : 'off')}" },
  { t: 'text', x: 0, y: 62, font: '6x10', text: "{battery.mv < 2500 ? 'USB / no battery' : battery.v + 'V ' + battery.pct + '%'}" },
  { t: 'bar', x: 92, y: 54, w: 32, h: 9, value: 'battery.pct', nub: true, show: 'battery.mv >= 2500' },
] };

/** The factory screen: the home page only, no banner. This is what the board's built-in screen is. */
export const FACTORY_SCENE: Scene = { v: 1, pages: [HOME_PAGE] };

/** The factory screen plus the banner pages (the old default; what the Factory look builds when "Show a message when a key is pressed" is on). */
export const DEFAULT_SCENE: Scene = { v: 1, pages: [...BANNER_PAGES, HOME_PAGE] };
