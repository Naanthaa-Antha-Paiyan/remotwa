// Browser-only: reads GIF / animated WebP / APNG (via WebCodecs ImageDecoder) or several still pictures into drawable frames.
export interface SourceFrame { image: CanvasImageSource; w: number; h: number; ms: number; close?: () => void }

declare class ImageDecoder {
  constructor(init: { data: ReadableStream | ArrayBuffer; type: string });
  tracks: { ready: Promise<void>; selectedTrack?: { frameCount: number } };
  decode(o: { frameIndex: number }): Promise<{ image: VideoFrame }>;
  close(): void;
  static isTypeSupported(type: string): Promise<boolean>;
}

export const MAX_SOURCE_FRAMES = 2000;

export async function decodeFiles(files: File[]): Promise<SourceFrame[]> {
  if (files.length === 0) throw new Error('no file chosen');
  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (sorted.length === 1) {
    const f = sorted[0]; const animated = /gif|webp|png/i.test(f.type) && typeof ImageDecoder !== 'undefined' && (await ImageDecoder.isTypeSupported(f.type).catch(() => false));
    if (animated) { const r = await decodeAnimated(f); if (r.length) return r; }
  }
  const out: SourceFrame[] = [];
  for (const f of sorted) {
    if (!f.type.startsWith('image/')) throw new Error(`${f.name} is not a picture`);
    const bmp = await createImageBitmap(f);
    out.push({ image: bmp, w: bmp.width, h: bmp.height, ms: 100, close: () => bmp.close() });
  }
  return out;
}

async function decodeAnimated(f: File): Promise<SourceFrame[]> {
  const dec = new ImageDecoder({ data: await f.arrayBuffer(), type: f.type });
  try {
    await dec.tracks.ready;
    const n = dec.tracks.selectedTrack?.frameCount ?? 1;
    if (n > MAX_SOURCE_FRAMES) throw new Error(`This file has ${n} frames; the limit for importing is ${MAX_SOURCE_FRAMES}. Trim it first.`);
    const out: SourceFrame[] = [];
    for (let i = 0; i < n; i++) {
      const { image } = await dec.decode({ frameIndex: i });
      const bmp = await createImageBitmap(image);
      out.push({ image: bmp, w: bmp.width, h: bmp.height, ms: Math.max(10, (image.duration ?? 100000) / 1000), close: () => bmp.close() });
      image.close();
    }
    return out;
  } finally { dec.close(); }
}
