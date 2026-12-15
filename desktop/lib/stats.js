// CPU, memory and disk load of this PC (no extra programs needed). GPU load is not available without vendor tools, so it is sent as "not available".
const os = require('os'), fs = require('fs'), path = require('path');

function createCpuSampler(cpus = () => os.cpus()) {
  let last = null;
  const read = () => cpus().reduce((a, c) => { const t = c.times; const total = t.user + t.nice + t.sys + t.idle + t.irq; return { idle: a.idle + t.idle, total: a.total + total }; }, { idle: 0, total: 0 });
  return () => {
    const now = read(); const prev = last; last = now;
    if (!prev) return null;                                         // the first call has nothing to compare with
    const total = now.total - prev.total, idle = now.idle - prev.idle;
    return total > 0 ? Math.round((100 * (total - idle)) / total) : null;
  };
}
const ramPercent = (total = os.totalmem(), free = os.freemem()) => (total > 0 ? Math.round((100 * (total - free)) / total) : null);
async function diskPercent(dir = (process.env.SystemDrive || 'C:') + path.sep, statfs = fs.promises.statfs) {
  try { const s = await statfs(dir); return s.blocks > 0 ? Math.round((100 * (s.blocks - s.bavail)) / s.blocks) : null; } catch { return null; }
}
module.exports = { createCpuSampler, ramPercent, diskPercent };
