// Starter scenes for the editor. "Default" is identical to the screen the board shows out of the box.
import { BANNER_PAGES, FACTORY_SCENE } from './default';
import type { Scene } from './scene';

const banner = BANNER_PAGES;       // the action banner pages are shared by the other templates

export interface Template { id: string; name: string; description: string; scene: Scene }
export const TEMPLATES: Template[] = [
  { id: 'default', name: 'Default', description: 'The screen the controller shows out of the box.', scene: FACTORY_SCENE },
  { id: 'overview', name: 'Status overview', description: 'Icons for fan, AC and light with their state, and the battery.', scene: { v: 1, pages: [
    ...banner,
    { id: 'home', when: '1', widgets: [
      { t: 'icon', x: 2, y: 2, name: 'fan' }, { t: 'text', x: 22, y: 14, font: '6x10', text: "{fan.on ? 'on  speed ' + fan.speed : 'off'}" },
      { t: 'icon', x: 2, y: 22, name: 'snowflake' }, { t: 'text', x: 22, y: 34, font: '6x10', text: "{ac.on ? 'on  ' + ac.temp + 'C' : 'off'}" },
      { t: 'icon', x: 2, y: 42, name: 'bulb' }, { t: 'text', x: 22, y: 54, font: '6x10', text: "{light.on ? 'on' : 'off'}" },
      { t: 'rect', x: 0, y: 0, w: 128, h: 64 },
      { t: 'icon', x: 108, y: 2, name: 'bluetooth', show: 'ble' }, { t: 'bar', x: 92, y: 50, w: 32, h: 9, value: 'battery.pct', nub: true, show: 'battery.mv >= 2500' },
      { t: 'text', x: 92, y: 46, font: '5x7', text: "{battery.mv >= 2500 ? battery.pct + '%' : 'USB'}" },
    ] },
  ] } },
  { id: 'big', name: 'Big current appliance', description: 'Large text for whatever the knob controls right now.', scene: { v: 1, pages: [
    ...banner,
    { id: 'fan', when: 'target == 1', widgets: [{ t: 'text', x: 64, y: 22, font: '10x20', align: 'center', text: 'FAN' }, { t: 'text', x: 64, y: 58, font: 'logisoso32', align: 'center', text: "{fan.on ? fan.speed : '-'}" }] },
    { id: 'ac', when: 'target == 2', widgets: [{ t: 'text', x: 64, y: 22, font: '10x20', align: 'center', text: 'AC' }, { t: 'text', x: 64, y: 58, font: 'logisoso32', align: 'center', text: "{ac.on ? ac.temp + 'C' : 'off'}" }] },
    { id: 'light', when: 'target == 3', widgets: [{ t: 'text', x: 64, y: 22, font: '10x20', align: 'center', text: 'LIGHT' }, { t: 'text', x: 64, y: 58, font: 'logisoso32', align: 'center', text: "{light.on ? 'on' : 'off'}" }] },
    { id: 'idle', when: '1', widgets: [{ t: 'text', x: 64, y: 40, font: '10x20', align: 'center', text: 'Ready' }] },
  ] } },
  { id: 'minimal', name: 'Minimal', description: 'Just the battery and how long the board has been on.', scene: { v: 1, pages: [
    ...banner,
    { id: 'home', when: '1', widgets: [
      { t: 'text', x: 64, y: 28, font: '9x15', align: 'center', text: "{battery.mv >= 2500 ? battery.pct + '%' : 'USB power'}" },
      { t: 'text', x: 64, y: 52, font: '6x10', align: 'center', text: '{pad(uptime_s / 60, 2)} min on' },
    ] },
  ] } },
  { id: 'calibration', name: 'Calibration', description: 'Corners, a ruler and every font, to compare the preview with the real screen.', scene: { v: 1, pages: [
    { id: 'cal', when: '1', widgets: [
      { t: 'rect', x: 0, y: 0, w: 128, h: 64 }, { t: 'line', x1: 0, y1: 0, x2: 127, y2: 63 }, { t: 'line', x1: 127, y1: 0, x2: 0, y2: 63 },
      { t: 'text', x: 3, y: 16, font: '5x7', text: '5x7 Hello 0123' }, { t: 'text', x: 3, y: 27, font: '6x10', text: '6x10 Hello 0123' },
      { t: 'text', x: 3, y: 40, font: '6x13', text: '6x13 Hello' }, { t: 'text', x: 3, y: 52, font: '7x13b', text: '7x13b Hello' },
      { t: 'bar', x: 80, y: 44, w: 40, h: 9, value: '50', nub: true }, { t: 'icon', x: 100, y: 4, name: 'bolt' },
    ] },
  ] } },
];
