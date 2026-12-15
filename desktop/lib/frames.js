// Frames for the OLED widgets: the payload of a vendor HID data frame (channel 6). Layout: docs/webhid-plan.md and firmware widgets.h (Widgets::Data).
const clampPct = (v) => (v == null || Number.isNaN(v) ? 255 : Math.max(0, Math.min(100, Math.round(v))));
const u32 = (n) => { const v = Math.max(0, Math.min(0xffffffff, Math.floor(Number(n) || 0))); return [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255]; };

/** PC stats: [1][cpu%][ram%][disk%][gpu%], 255 = not available. */
function encodePcStats({ cpu, ram, disk, gpu }) { return [1, clampPct(cpu), clampPct(ram), clampPct(disk), clampPct(gpu)]; }

/** YouTube: [2][flags][subs u32][views u32][likes u32][title length][title]. flags: 1 = subscribers hidden, 2 = no video yet, 4 = likes hidden. */
function encodeYoutube({ subs, subsHidden, views, likes, likesHidden, hasVideo = true, title = '' }) {
  const flags = (subsHidden ? 1 : 0) | (hasVideo ? 0 : 2) | (likesHidden ? 4 : 0);
  const t = Array.from(Buffer.from(String(title).normalize('NFKD').replace(/[^\x20-\x7e]/g, '?'), 'latin1')).slice(0, 32);
  return [2, flags, ...u32(subs), ...u32(views), ...u32(likes), t.length, ...t];
}
module.exports = { encodePcStats, encodeYoutube, clampPct };
