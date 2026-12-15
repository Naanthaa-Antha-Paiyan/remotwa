// Animation file format (stored on the board as /anim.bin), shared with firmware/desk_controller/anim.h. Spec: docs/animations.md.
//   header  : DA 01 | frames u16 LE | fps u8 | 00
//   frames  : [len u16 LE][payload] ... payload = XOR-delta against the previous frame, run-length coded
//             (byte 00 + count = "count unchanged bytes", any other byte = XOR into the next byte). Frame 0 is against a blank screen,
//             and the player starts from blank again when the loop restarts.
//   trailer : CRC-16/CCITT-FALSE of everything before it.
// A frame is the OLED frame buffer: 8 pages x 128 columns, bit 0 = top pixel of the page.
import { crc16 } from '../protocol/codec';

export const FRAME_BYTES = 1024;
export const ANIM_LIMITS = { fileBytes: 600 * 1024, frames: 600, fpsMax: 20, fpsMin: 1, headerBytes: 6 } as const;

export class AnimError extends Error { constructor(message: string) { super(message); } }

/** XOR-delta + zero-run coding of one frame against the previous (or blank) one. */
export function encodeDelta(prev: Uint8Array, cur: Uint8Array): Uint8Array {
  const out: number[] = []; let run = 0;
  const flush = () => { while (run > 0) { const n = Math.min(255, run); out.push(0, n); run -= n; } };
  for (let i = 0; i < FRAME_BYTES; i++) {
    const d = prev[i] ^ cur[i];
    if (d === 0) run++; else { flush(); out.push(d); }
  }
  flush();
  return Uint8Array.from(out);
}
/** Applies a payload to `buf` in place. Throws if it is malformed (must cover exactly 1024 bytes). */
export function applyDelta(payload: ArrayLike<number>, buf: Uint8Array): void {
  let pos = 0;
  for (let i = 0; i < payload.length; i++) {
    const b = payload[i];
    if (b === 0) { const run = payload[++i]; if (!run) throw new AnimError('bad run in frame'); pos += run; }
    else { if (pos >= FRAME_BYTES) throw new AnimError('frame data runs past the end'); buf[pos++] ^= b; }
    if (pos > FRAME_BYTES) throw new AnimError('frame data runs past the end');
  }
  if (pos !== FRAME_BYTES) throw new AnimError('frame does not cover the whole screen');
}

export function encodeAnimation(frames: Uint8Array[], fps: number): Uint8Array {
  if (frames.length < 1 || frames.length > ANIM_LIMITS.frames) throw new AnimError(`an animation needs 1 to ${ANIM_LIMITS.frames} frames`);
  if (!Number.isInteger(fps) || fps < ANIM_LIMITS.fpsMin || fps > ANIM_LIMITS.fpsMax) throw new AnimError(`speed must be ${ANIM_LIMITS.fpsMin} to ${ANIM_LIMITS.fpsMax} frames per second`);
  const parts: number[] = [0xda, 0x01, frames.length & 0xff, frames.length >> 8, fps, 0];
  let prev: Uint8Array = new Uint8Array(FRAME_BYTES);
  for (const f of frames) {
    if (f.length !== FRAME_BYTES) throw new AnimError('every frame must be 1024 bytes');
    const p = encodeDelta(prev, f);
    parts.push(p.length & 0xff, p.length >> 8); for (const b of p) parts.push(b);
    prev = f;
  }
  const out = new Uint8Array(parts.length + 2); out.set(parts);
  const c = crc16(out.subarray(0, parts.length)); out[parts.length] = c & 0xff; out[parts.length + 1] = c >> 8;
  if (out.length > ANIM_LIMITS.fileBytes) throw new AnimError(`the animation is ${Math.ceil((out.length - ANIM_LIMITS.fileBytes) / 1024)} KB too big (${Math.ceil(out.length / 1024)} KB of ${ANIM_LIMITS.fileBytes / 1024} KB)`);
  return out;
}

export function decodeAnimation(b: Uint8Array): { fps: number; frames: Uint8Array[] } {
  if (b.length < ANIM_LIMITS.headerBytes + 2 || b.length > ANIM_LIMITS.fileBytes) throw new AnimError('wrong file size');
  if (crc16(b.subarray(0, b.length - 2)) !== (b[b.length - 2] | (b[b.length - 1] << 8))) throw new AnimError('CRC mismatch');
  if (b[0] !== 0xda || b[1] !== 0x01) throw new AnimError('not an animation file');
  const n = b[2] | (b[3] << 8), fps = b[4];
  if (n < 1 || n > ANIM_LIMITS.frames || fps < ANIM_LIMITS.fpsMin || fps > ANIM_LIMITS.fpsMax) throw new AnimError('bad header');
  const end = b.length - 2; let i = ANIM_LIMITS.headerBytes; let buf: Uint8Array = new Uint8Array(FRAME_BYTES); const frames: Uint8Array[] = [];
  for (let k = 0; k < n; k++) {
    if (i + 2 > end) throw new AnimError('file is cut short');
    const len = b[i] | (b[i + 1] << 8); i += 2;
    if (len < 2 || i + len > end) throw new AnimError('file is cut short');
    buf = buf.slice(); applyDelta(b.subarray(i, i + len), buf); frames.push(buf); i += len;
  }
  if (i !== end) throw new AnimError('extra data after the last frame');
  return { fps, frames };
}

/** Packs a 128x64 1-bit picture (one byte 0/1 per pixel, row-major) into the OLED frame-buffer layout. */
export function pixelsToFrame(px: ArrayLike<number>): Uint8Array {
  const f = new Uint8Array(FRAME_BYTES);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++) if (px[y * 128 + x]) f[(y >> 3) * 128 + x] |= 1 << (y & 7);
  return f;
}
