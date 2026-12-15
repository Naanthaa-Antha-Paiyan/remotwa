// Parsers for the `state` characteristic and `events` notifications (docs/ble-protocol.md).
import { EventType } from './ids';

export interface DeviceState {
  fanOn: boolean; fanSpeed: number; acOn: boolean; acTemp: number; lightOn: boolean;
  target: number; batteryPct: number; batteryMv: number; displayAsleep: boolean; testScreen: boolean;
  configVersion: number; queueLength: number;
}

export function parseState(b: Uint8Array): DeviceState {
  if (b.length < 12) throw new Error(`state packet too short (${b.length})`);
  return {
    fanOn: b[0] !== 0, fanSpeed: b[1], acOn: b[2] !== 0, acTemp: b[3], lightOn: b[4] !== 0, target: b[5],
    batteryPct: b[6], batteryMv: b[7] | (b[8] << 8), displayAsleep: (b[9] & 1) !== 0, testScreen: (b[9] & 4) !== 0,
    configVersion: b[10], queueLength: b[11],
  };
}

export type DeckEvent =
  | { kind: 'keyDown' | 'keyUp' | 'keyHold'; key: number }
  | { kind: 'knob'; delta: number }
  | { kind: 'knobPush' }
  | { kind: 'irSent'; label: string }
  | { kind: 'configResult'; code: number; version: number }
  | { kind: 'commandAck'; op: number; status: number; version?: string }   // firmware 0.8.1+ answers the version request with the version inside the ack
  | { kind: 'version'; text: string }
  | { kind: 'displayResult'; code: number }
  | { kind: 'capture'; index: number; total: number; data: Uint8Array }
  | { kind: 'unknown'; bytes: number[] };

export function parseEvent(b: Uint8Array): DeckEvent {
  switch (b[0]) {
    case EventType.KeyDown: return { kind: 'keyDown', key: b[1] };
    case EventType.KeyUp: return { kind: 'keyUp', key: b[1] };
    case EventType.KeyHold: return { kind: 'keyHold', key: b[1] };
    case EventType.Knob: return { kind: 'knob', delta: (b[1] << 24) >> 24 };
    case EventType.KnobPush: return { kind: 'knobPush' };
    case EventType.IrSent: return { kind: 'irSent', label: new TextDecoder().decode(b.subarray(1)) };
    case EventType.ConfigResult: return { kind: 'configResult', code: b[1], version: b[2] };
    case EventType.CommandAck: return b.length >= 6 && b[1] === 4 ? { kind: 'commandAck', op: b[1], status: b[2], version: `${b[3]}.${b[4]}.${b[5]}` } : { kind: 'commandAck', op: b[1], status: b[2] };
    case EventType.DisplayResult: return { kind: 'displayResult', code: b[1] };
    case EventType.Capture: return { kind: 'capture', index: b[1], total: b[2], data: b.slice(3) };
    case EventType.Version: return { kind: 'version', text: `${b[1]}.${b[2]}.${b[3]}` };
    default: return { kind: 'unknown', bytes: Array.from(b) };
  }
}
