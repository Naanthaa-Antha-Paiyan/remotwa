// Checks a firmware file in the browser before it is sent to the board. The board checks again (size, checksum, image validity).
export const MAX_IMAGE = 0x140000;          // one app partition of the board (1.25 MB)
const MIN_IMAGE = 256;
const ESP32_S3 = 9;

/** CRC-32 (IEEE 802.3, same as zlib). The board computes the same over what it received. */
const TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(b: Uint8Array): number { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

export interface ImageCheck { ok: boolean; problem?: string; version?: string; size: number }

const MARKER = new TextEncoder().encode('REMOTWA-FW:');
function findMarker(b: Uint8Array): string | undefined {
  outer: for (let i = 0; i + MARKER.length + 5 < b.length; i++) {
    if (b[i] !== MARKER[0]) continue;
    for (let k = 1; k < MARKER.length; k++) if (b[i + k] !== MARKER[k]) continue outer;
    let s = ''; for (let j = i + MARKER.length; j < b.length && s.length < 12; j++) { const ch = String.fromCharCode(b[j]); if (!/[0-9.]/.test(ch)) break; s += ch; }
    if (/^\d+\.\d+\.\d+$/.test(s)) return s;
  }
  return undefined;
}

export function checkImage(b: Uint8Array): ImageCheck {
  const size = b.length;
  if (size < MIN_IMAGE) return { ok: false, size, problem: 'This file is far too small to be firmware.' };
  if (size > MAX_IMAGE) return { ok: false, size, problem: `This file is ${(size / 1024).toFixed(0)} KB; the board has room for ${MAX_IMAGE / 1024} KB. It is probably the "merged" file: use desk_controller.ino.bin (or the file from firmware/releases).` };
  if (b[0] !== 0xe9) return { ok: false, size, problem: 'This is not an ESP32 firmware image (it should start with the byte E9).' };
  if ((b[12] | (b[13] << 8)) !== ESP32_S3) return { ok: false, size, problem: 'This firmware is built for a different chip (the board is an ESP32-S3).' };
  const version = findMarker(b);
  if (!version) return { ok: false, size, problem: 'This file does not look like remotwa firmware (no version marker). Firmware older than 0.8.0 cannot be installed this way either.' };
  return { ok: true, size, version };
}

/** -1, 0, 1 for dotted versions a vs b. */
export function compareVersions(a: string, b: string): number {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return d < 0 ? -1 : 1; }
  return 0;
}
