// Shared constants of the display program format (mirrored in firmware/desk_controller/scene.h). Spec: docs/display-format.md.
export const MAGIC = 0xd5;
export const FORMAT = 1;
export const LIMITS = { bytes: 2048, pages: 8, widgetsPerPage: 32, textChars: 64, exprTokens: 32, stack: 8, strings: 64, stringLen: 64, valueLen: 47, bitmapMax: 1024 } as const;

export const Op = {
  PushI16: 0x01, PushStr: 0x02, Var: 0x03,
  Add: 0x10, Sub: 0x11, Mul: 0x12, Div: 0x13, Neg: 0x15, Not: 0x16,
  Eq: 0x20, Ne: 0x21, Lt: 0x22, Le: 0x23, Gt: 0x24, Ge: 0x25, And: 0x26, Or: 0x27,
  Select: 0x30, Min: 0x31, Max: 0x32, Abs: 0x33, Pad: 0x34, Len: 0x35, Clamp: 0x37,
} as const;

/** Stack effect (pops, pushes) of every opcode without operands bytes handled separately. */
export const OP_ARITY: Record<number, number> = {
  [Op.Add]: 2, [Op.Sub]: 2, [Op.Mul]: 2, [Op.Div]: 2, [Op.Neg]: 1, [Op.Not]: 1,
  [Op.Eq]: 2, [Op.Ne]: 2, [Op.Lt]: 2, [Op.Le]: 2, [Op.Gt]: 2, [Op.Ge]: 2, [Op.And]: 2, [Op.Or]: 2,
  [Op.Select]: 3, [Op.Min]: 2, [Op.Max]: 2, [Op.Abs]: 1, [Op.Pad]: 2, [Op.Len]: 1, [Op.Clamp]: 3,
};

export const WidgetType = { Text: 1, Bar: 2, Rect: 3, Line: 4, Icon: 5, Bitmap: 6 } as const;
export const Flag = { AlignMask: 0x03, AlignCenter: 1, AlignRight: 2, Invert: 0x04, Fill: 0x08, Nub: 0x10, Round: 0x20 } as const;

/** Variables an expression can read; the index is the VAR operand. */
export const VARS: Array<{ name: string; type: 'int' | 'str'; doc: string }> = [
  { name: 'fan.on', type: 'int', doc: '1 when the fan is believed on' },
  { name: 'fan.speed', type: 'int', doc: 'fan speed 1-5' },
  { name: 'ac.on', type: 'int', doc: '1 when the AC is believed on' },
  { name: 'ac.temp', type: 'int', doc: 'AC set temperature in C' },
  { name: 'light.on', type: 'int', doc: '1 when the light is believed on' },
  { name: 'target', type: 'int', doc: 'what the knob controls: 0 none, 1 fan, 2 AC, 3 light' },
  { name: 'target_name', type: 'str', doc: 'name of the knob target' },
  { name: 'battery.pct', type: 'int', doc: 'battery percent' },
  { name: 'battery.mv', type: 'int', doc: 'battery millivolts' },
  { name: 'battery.v', type: 'str', doc: 'battery volts with 2 decimals, e.g. 3.98' },
  { name: 'ble', type: 'int', doc: '1 when a Bluetooth link is open' },
  { name: 'pc', type: 'int', doc: '1 when the PC keyboard link is active' },
  { name: 'last', type: 'str', doc: 'text of the last action or message' },
  { name: 'since_action_ms', type: 'int', doc: 'milliseconds since the last action/message (999999 if none)' },
  { name: 'uptime_s', type: 'int', doc: 'seconds since power-on' },
  { name: 'banner', type: 'int', doc: '1 while an action/message banner should be shown (1.5 s after a key, or N s for a "Show message" action)' },
];
export const VAR_INDEX: Record<string, number> = Object.fromEntries(VARS.map((v, i) => [v.name, i]));

export const FONTS = ['5x7', '6x10', '6x13', '7x13b', '9x15', '10x20', 'logisoso20', 'logisoso32'] as const;
export type FontName = (typeof FONTS)[number];
export const ICON_NAMES = ['fan', 'snowflake', 'bulb', 'battery', 'bluetooth', 'bolt'] as const;
export type IconName = (typeof ICON_NAMES)[number];
