// Builds the icon set from assets/icon-source.webp. Run:  cd desktop && npx electron ../assets/make-icons
// (Electron's Chromium decodes the webp and draws the PNGs; no extra tools needed.)
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path');
const OUT = path.join(__dirname, '..');
const SRC = path.join(OUT, 'icon-source.webp');

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { webSecurity: false } });
  await win.loadURL('about:blank');
  const b64 = fs.readFileSync(SRC).toString('base64');
  const result = await win.webContents.executeJavaScript(`(async () => {
    const img = new Image(); img.src = 'data:image/webp;base64,${b64}'; await img.decode();
    const W = img.naturalWidth;
    // background colour of the source (a corner pixel) and the glyph's bounding box (everything clearly lighter than the background)
    const probe = document.createElement('canvas'); probe.width = probe.height = W; const pc = probe.getContext('2d', { willReadFrequently: true }); pc.drawImage(img, 0, 0);
    const px = (x, y) => pc.getImageData(x, y, 1, 1).data; const bgp = px(40, 40); const bg = [bgp[0], bgp[1], bgp[2]];
    const data = pc.getImageData(0, 0, W, W).data; let x0 = W, y0 = W, x1 = 0, y1 = 0;
    for (let y = 0; y < W; y += 2) for (let x = 0; x < W; x += 2) { const i = (y * W + x) * 4; if (data[i] > 150) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
    const gw = x1 - x0, gh = y1 - y0, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, side = gw * 1.22;
    const bgCss = 'rgb(' + bg.join(',') + ')';
    const tile = (size, dot) => {
      const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d');
      const r = size * 0.22; g.beginPath(); g.roundRect(0, 0, size, size, r); g.clip();
      g.fillStyle = bgCss; g.fillRect(0, 0, size, size);
      g.imageSmoothingQuality = 'high'; g.drawImage(img, cx - side / 2, cy - side / 2, side, side, 0, 0, size, size);
      if (dot) { const rr = size * 0.2, px0 = size - rr * 1.15, py0 = size - rr * 1.15; g.fillStyle = bgCss; g.beginPath(); g.arc(px0, py0, rr * 1.35, 0, 7); g.fill(); g.fillStyle = dot; g.beginPath(); g.arc(px0, py0, rr, 0, 7); g.fill(); }
      return c.toDataURL('image/png');
    };
    // glyph only: the dark background becomes transparent (alpha from brightness), the glyph stays white
    const glyph = (size) => {
      const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d', { willReadFrequently: true });
      g.imageSmoothingQuality = 'high'; g.drawImage(img, cx - gw * 0.55, cy - gw * 0.55, gw * 1.1, gw * 1.1, 0, 0, size, size);
      const d = g.getImageData(0, 0, size, size); for (let i = 0; i < d.data.length; i += 4) { const lum = d.data[i]; const a = Math.max(0, Math.min(255, (lum - bg[0]) * 255 / (255 - bg[0]))); d.data[i] = d.data[i + 1] = d.data[i + 2] = 255; d.data[i + 3] = a; }
      g.putImageData(d, 0, 0); return c.toDataURL('image/png');
    };
    const out = {};
    for (const s of [16, 32, 48, 64, 128, 180, 192, 256, 512]) out['icon-tile-' + s + '.png'] = tile(s);
    out['icon-glyph-512.png'] = glyph(512);
    out['tray-connected.png'] = tile(64, '#3cc85a'); out['tray-waiting.png'] = tile(64, '#e6aa28'); out['tray-error.png'] = tile(64, '#dc4646'); out['tray-starting.png'] = tile(64, '#8c8c8c');
    return { out, bg, box: [x0, y0, x1, y1] };
  })()`);
  for (const [name, url] of Object.entries(result.out)) fs.writeFileSync(path.join(OUT, name), Buffer.from(url.split(',')[1], 'base64'));
  console.log('background', result.bg.join(','), 'glyph box', result.box.join(','), 'files', Object.keys(result.out).length);
  app.quit();
});
