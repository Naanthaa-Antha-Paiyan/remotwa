// "Looks": simple presets with a few plain options each. A preset builds an ordinary Scene, so everything downstream
// (compiler, board, advanced editor, JSON) is unchanged.
import { BANNER_PAGES, BENTO_PAGE, HOME_PAGE } from './default';
import type { Page, Scene, Widget } from './scene';
import type { FontName } from './ops';
import { FONT_METRICS } from './fonts';

export type OptionValue = boolean | string;
export interface OptionDef { id: string; label: string; type: 'toggle' | 'choice' | 'text'; choices?: Array<[string, string]>; hint?: string; maxFor?: (o: Options) => number }
export type Options = Record<string, OptionValue>;
export interface Preset { id: string; name: string; description: string; options: OptionDef[]; defaults: Options; build: (o: Options) => Scene }

const withBanner = (o: Options, pages: Page[]): Scene => ({ v: 1, pages: [...(o.banner ? structuredClone(BANNER_PAGES) : []), ...pages] });
const bannerOpt: OptionDef = { id: 'banner', label: 'Show a message when a key is pressed', type: 'toggle', hint: 'A big flash such as “fan ON” for about a second. Off by default. Turning it off also hides “Show message” key actions.' };
const batteryText = "{battery.mv >= 2500 ? battery.pct + '%' : 'USB'}";
const batteryBar = (x: number, y: number, w = 32): Widget[] => [
  { t: 'bar', x, y, w, h: 9, value: 'battery.pct', nub: true, show: 'battery.mv >= 2500' },
];
const str = (o: Options, k: string) => String(o[k] ?? '');

/** Characters that fit across the 128 px screen for a font (what the text boxes allow). */
export const fitChars = (font: FontName) => Math.floor(128 / FONT_METRICS[font].w);
const nameFonts: Record<string, FontName> = { medium: '9x15', large: '10x20', huge: 'logisoso20' };

export const PRESETS: Preset[] = [
  { id: 'default', name: 'Factory', description: 'The screen the controller starts with.',
    options: [bannerOpt],
    defaults: { banner: false },
    build(o) { return withBanner(o, [structuredClone(BENTO_PAGE)]); } },

  { id: 'classic', name: 'Classic', description: 'Text rows for fan, AC and light with the battery below.',
    options: [
      { id: 'battery', label: 'Show the battery at the bottom', type: 'toggle' },
      { id: 'fan', label: 'Show the fan row', type: 'toggle' }, { id: 'ac', label: 'Show the AC row', type: 'toggle' }, { id: 'light', label: 'Show the light row', type: 'toggle' },
      { id: 'last', label: 'Show the status line at the top', type: 'toggle', hint: 'The small line that says “ready”, or “fan ON” after a key press' },
      bannerOpt,
    ],
    defaults: { battery: true, fan: true, ac: true, light: true, last: true, banner: false },
    build: (o) => {
      // Built from the classic list layout so that, with everything on, it is CLASSIC_SCENE. Rows are re-spaced when some are hidden.
      const home = HOME_PAGE.widgets;                                    // [last action, fan, AC, light, battery text, battery bar]
      const w: Widget[] = [];
      if (o.last) w.push(structuredClone(home[0]));                       // status line on top
      const rows = [[o.fan, home[1]], [o.ac, home[2]], [o.light, home[3]]].filter(([on]) => on).map(([, x]) => structuredClone(x as Widget));
      const top = o.last ? 24 : 12, pitch = 12;                           // rows close up under the status line, or move up when it is hidden
      rows.forEach((r, i) => { if (r.t === 'text') r.y = top + i * pitch; w.push(r); });
      if (o.battery) w.push(structuredClone(home[4]), structuredClone(home[5]));     // battery along the bottom edge
      if (!w.length) w.push({ t: 'text', x: 64, y: 38, font: '9x15', align: 'center', text: 'Nothing selected' });
      return withBanner(o, [{ id: 'home', when: '1', widgets: w }]);
    } },

  { id: 'overview', name: 'Overview', description: 'Fan, AC and light at a glance, with the battery.',
    options: [
      { id: 'fan', label: 'Show the fan', type: 'toggle' }, { id: 'ac', label: 'Show the AC', type: 'toggle' }, { id: 'light', label: 'Show the light', type: 'toggle' },
      { id: 'battery', label: 'Show the battery', type: 'toggle' },
      { id: 'icons', label: 'Use pictures', type: 'toggle', hint: 'Small icons instead of words' }, bannerOpt,
    ],
    defaults: { fan: true, ac: true, light: true, battery: true, icons: true, banner: false },
    build: (o) => {
      const rows: Array<[string, string, string]> = [];            // [icon, label, state text]
      if (o.fan) rows.push(['fan', 'Fan', "{fan.on ? 'speed ' + fan.speed : 'off'}"]);
      if (o.ac) rows.push(['snowflake', 'AC', "{ac.on ? ac.temp + 'C' : 'off'}"]);
      if (o.light) rows.push(['bulb', 'Light', "{light.on ? 'on' : 'off'}"]);
      const w: Widget[] = [];
      const top = 2, pitch = o.icons ? 17 : 14;                    // status rows on top, the battery along the bottom edge
      rows.forEach(([icon, label, state], i) => {
        if (o.icons) { w.push({ t: 'icon', x: 2, y: top + i * pitch, name: icon as never }, { t: 'text', x: 24, y: top + i * pitch + 12, font: '7x13b', text: `${label} ${state}` }); }
        else w.push({ t: 'text', x: 0, y: 12 + i * pitch, font: '7x13b', text: `${label.padEnd(5)} ${state}` });
      });
      if (o.battery) { w.push({ t: 'text', x: 0, y: 62, font: '6x10', text: batteryText }, ...batteryBar(92, 54)); }
      if (!w.length) w.push({ t: 'text', x: 64, y: 38, font: '9x15', align: 'center', text: 'Nothing selected' });
      return withBanner(o, [{ id: 'home', when: '1', widgets: w }]);
    } },

  { id: 'big', name: 'Big', description: 'Large numbers for whatever the knob controls.',
    options: [
      { id: 'size', label: 'Size', type: 'choice', choices: [['medium', 'Medium'], ['large', 'Large']] },
      { id: 'name', label: 'Show the name (FAN, AC, LIGHT)', type: 'toggle' },
      { id: 'idle', label: 'Text when nothing is selected', type: 'text', maxFor: () => 12 }, bannerOpt,
    ],
    defaults: { size: 'large', name: true, idle: 'Ready', banner: false },
    build: (o) => {
      const big: FontName = o.size === 'large' ? 'logisoso32' : 'logisoso20', small: FontName = o.size === 'large' ? '10x20' : '9x15';
      const page = (id: string, target: number, name: string, value: string): Page => ({ id, when: `target == ${target}`, widgets: [
        ...(o.name ? [{ t: 'text', x: 64, y: o.size === 'large' ? 20 : 18, font: small, align: 'center', text: name } as Widget] : []),
        { t: 'text', x: 64, y: o.name ? (o.size === 'large' ? 58 : 50) : (o.size === 'large' ? 48 : 40), font: big, align: 'center', text: value },
      ] });
      return withBanner(o, [
        page('fan', 1, 'FAN', "{fan.on ? fan.speed : '-'}"), page('ac', 2, 'AC', "{ac.on ? ac.temp + 'C' : 'off'}"), page('light', 3, 'LIGHT', "{light.on ? 'on' : 'off'}"),
        { id: 'idle', when: '1', widgets: [{ t: 'text', x: 64, y: 40, font: small, align: 'center', text: str(o, 'idle').replace(/[{}]/g, '').slice(0, 12) || ' ' }] },
      ]);
    } },

  { id: 'minimal', name: 'Minimal', description: 'Just one or two things, nice and calm.',
    options: [
      { id: 'show', label: 'Show', type: 'choice', choices: [['battery', 'Battery'], ['uptime', 'Time since power-on'], ['both', 'Both']] },
      { id: 'size', label: 'Size', type: 'choice', choices: [['medium', 'Medium'], ['large', 'Large']] }, bannerOpt,
    ],
    defaults: { show: 'battery', size: 'large', banner: false },
    build: (o) => {
      const f: FontName = o.size === 'large' ? 'logisoso20' : '9x15';
      const bat: Widget = { t: 'text', x: 64, y: o.show === 'both' ? 26 : 42, font: f, align: 'center', text: batteryText };
      const up: Widget = { t: 'text', x: 64, y: o.show === 'both' ? 56 : 42, font: o.show === 'both' ? '9x15' : f, align: 'center', text: "{uptime_s < 60 ? uptime_s + ' s' : uptime_s < 3600 ? uptime_s / 60 + ' min' : uptime_s / 3600 + ' h'}" };
      return withBanner(o, [{ id: 'home', when: '1', widgets: o.show === 'battery' ? [bat] : o.show === 'uptime' ? [up] : [bat, up] }]);
    } },

  { id: 'nametag', name: 'Name tag', description: 'Your own words in big letters.',
    options: [
      { id: 'size', label: 'Letter size', type: 'choice', choices: [['medium', 'Medium'], ['large', 'Large'], ['huge', 'Huge']] },
      { id: 'line1', label: 'First line', type: 'text', maxFor: (o) => fitChars(nameFonts[str(o, 'size')] ?? '10x20') },
      { id: 'line2', label: 'Second line (optional)', type: 'text', maxFor: (o) => fitChars(nameFonts[str(o, 'size')] ?? '10x20') },
      { id: 'battery', label: 'Show the battery in the corner', type: 'toggle' }, bannerOpt,
    ],
    defaults: { size: 'large', line1: 'Hello!', line2: '', battery: false, banner: false },
    build: (o) => {
      const f = nameFonts[str(o, 'size')] ?? '10x20'; const max = fitChars(f); const two = str(o, 'line2').trim() !== '';
      const clean = (s: string) => s.replace(/[{}]/g, '').slice(0, max);
      const asc = FONT_METRICS[f].asc, base = (two ? 30 : 38) + Math.round(asc / 3);
      const w: Widget[] = [{ t: 'text', x: 64, y: two ? Math.min(base, 62 - FONT_METRICS[f].asc - 4) : base, font: f, align: 'center', text: clean(str(o, 'line1')) || ' ' }];
      if (two) w.push({ t: 'text', x: 64, y: 62, font: f, align: 'center', text: clean(str(o, 'line2')) });
      if (o.battery) w.push(...batteryBar(94, 1, 32));
      return withBanner(o, [{ id: 'home', when: '1', widgets: w }]);
    } },
];

export const presetById = (id: string) => PRESETS.find((p) => p.id === id);
export function buildPreset(id: string, o: Options): Scene { const p = presetById(id)!; return p.build({ ...p.defaults, ...o }); }
