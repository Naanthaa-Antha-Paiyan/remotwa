// A scene that exercises every expression operator, plus the variable values and the expected text of every widget.
// The firmware self-test renders this scene with the same variables and must produce exactly the same strings (shared vectors).
import type { Scene } from './scene';
import type { VarValues } from './expr';

export const SELF_TEST_VARS: VarValues = {
  'fan.on': 1, 'fan.speed': 3, 'ac.on': 0, 'ac.temp': 27, 'light.on': 0, target: 2, target_name: 'AC', 'battery.pct': 82, 'battery.mv': 3980,
  'battery.v': '3.98', ble: 1, pc: 0, last: 'fan ON', since_action_ms: 700, uptime_s: 125, banner: 0,
};
const templates = [
  '{1 + 2 * 3}', '{-7 / 2}|{5 / 0}|{7 - 10}', '{min(3, 9)}{max(3, 9)}{abs(-4)}{clamp(150, 0, 100)}', "{pad(7, 3)}|{len('hello')}|{len(fan.speed)}",
  "{fan.on ? 'on' : 'off'}{ac.on ? 'on' : light.on ? 'L' : 'none'}", "{'12abc' * 2}{'abc' * 2}{'x' < 1}", '{32767 * 32767 * 4}',
  "{'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' + 'yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy'}", '{last}/{battery.v}/{target_name}/{since_action_ms}/{uptime_s}',
  "{last == 'fan ON' && !ac.on}{1 != 1}{battery.mv >= 3000 || 0}", "{'12abc' + 1}", "{pad('abcd', 2)}|{-5 + 2}|{(1 + 2) * 3}",
];
export const SELF_TEST_SCENE: Scene = {
  v: 1,
  pages: [{ id: 't', when: '1', widgets: templates.map((text, i) => ({ t: 'text' as const, x: 0, y: 9 + i, font: '6x10' as const, text })) }],
};
