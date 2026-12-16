// remotwa tray app. It serves the built web app (../web/dist) on 127.0.0.1 and shows it in a window. The page opens the remote over its
// Bluetooth HID link by itself (WebHID, no chooser), keeps its clock right, and reports its status to the tray. Closing the window hides it.
const { app, BrowserWindow, Tray, Menu, nativeImage, session, shell, ipcMain, powerMonitor, Notification, safeStorage } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');

const { encodePcStats, encodeYoutube } = require('./lib/frames');
const { createCpuSampler, ramPercent, diskPercent } = require('./lib/stats');
const { fetchYoutube } = require('./lib/youtube');
const VENDOR = 0x303a, PRODUCT = 0x8001;                      // the remote's ids (see hid_kbd.h)
const DIST = app.isPackaged ? path.join(process.resourcesPath, 'web-dist') : path.join(__dirname, '..', 'web', 'dist');
const PORT = 5180;                                            // falls back to any free port when taken
const START_HIDDEN = !process.argv.includes('--show');       // tray only by default (--show opens the window at start)

// Everything printed goes to remotwa.log in the app's data folder (%APPDATA%\remotwa-desktop) too, because a hidden app has no console.
const _log = (() => { try { const f = path.join(app.getPath('userData'), 'remotwa.log'); fs.mkdirSync(path.dirname(f), { recursive: true }); return (m) => fs.appendFileSync(f, new Date().toISOString() + ' ' + m + '\n'); } catch { return () => {}; } })();
const _cl = console.log; console.log = (...a) => { _cl(...a); _log(a.join(' ')); };
process.on('uncaughtException', (e) => _log('uncaught: ' + (e && e.stack || e)));
process.on('unhandledRejection', (e) => _log('unhandled: ' + (e && e.stack || e)));
console.log('[start] pid ' + process.pid + ' args ' + process.argv.slice(1).join(' '));
if (!app.requestSingleInstanceLock()) { console.log('[start] another instance is already running; asked it to show its window'); app.quit(); }
app.setAppUserModelId('com.remotwa.desktop');

let win = null, tray = null, server = null, baseUrl = '', quitting = false;
let status = { state: 'starting', text: 'starting' };
const isDeck = (d) => d && d.vendorId === VENDOR && d.productId === PRODUCT;
const icon = (name) => nativeImage.createFromPath(path.join(__dirname, 'tray', name + '.png'));

const loginArgs = () => (app.isPackaged ? ['--startup'] : [app.getAppPath(), '--startup']);
function startupEnabled() { return app.getLoginItemSettings({ path: process.execPath, args: loginArgs() }).openAtLogin; }
function setStartup(on) { app.setLoginItemSettings({ openAtLogin: on, path: process.execPath, args: loginArgs() }); refreshMenu(); }

function showWindow() { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
function syncNow() { if (win) win.webContents.executeJavaScript('window.remotwaAgent ? window.remotwaAgent.syncClock() : false').catch(() => {}); }

function refreshMenu() {
  if (!tray) return;
  tray.setToolTip(`remotwa: ${status.text}`);
  tray.setImage(icon(status.state));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `remotwa ${app.getVersion()}: ${status.text}`, enabled: false },
    { type: 'separator' },
    { label: 'Open settings', click: showWindow },
    { label: 'Sync clock now', click: syncNow },
    { label: 'Start with Windows', type: 'checkbox', checked: startupEnabled(), click: (i) => setStartup(i.checked) },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]));
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.webp': 'image/webp' };
function serve() {
  return new Promise((resolve, reject) => {
    server = http.createServer((req, res) => {
      let p = decodeURIComponent((req.url || '/').split('?')[0]); if (p.endsWith('/')) p += 'index.html';
      let file = path.normalize(path.join(DIST, p));
      if (!file.startsWith(DIST)) { res.writeHead(403); return res.end(); }               // never leave the dist folder
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' }); fs.createReadStream(file).pipe(res);
    });
    const listen = (port) => server.listen(port, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
    server.once('error', (e) => { if (e.code === 'EADDRINUSE' && PORT) { server.removeAllListeners('error'); server.once('error', reject); listen(0); } else reject(e); });
    listen(PORT);
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1180, height: 820, minWidth: 760, minHeight: 560, show: false, title: 'remotwa', backgroundColor: '#1d222c', icon: path.join(__dirname, 'icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false, contextIsolation: true, sandbox: true },
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(baseUrl)) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  win.on('close', (e) => { if (!quitting) { e.preventDefault(); win.hide(); } });                // stays alive in the tray: it is also the background agent
  win.webContents.on('console-message', (e) => { if (/remotwa|error/i.test(e.message)) console.log('[page]', e.message); });
  win.webContents.on('did-finish-load', () => console.log('[page] loaded'));
  win.webContents.on('did-fail-load', (_e, code, desc) => console.log('[page] load failed', code, desc));
  win.webContents.on('render-process-gone', (_e, d) => console.log('[page] renderer gone', d.reason));
  win.webContents.on('preload-error', (_e, p, err) => console.log('[page] preload error', err.message));
  win.loadURL(baseUrl);
  win.once('ready-to-show', () => { if (!START_HIDDEN) win.show(); });
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  // WebHID without a chooser: only the remote's collection is granted.
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'hid');
  session.defaultSession.setDevicePermissionHandler((d) => d.deviceType === 'hid' && isDeck(d.device));
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'hid'));
  session.defaultSession.on('select-hid-device', (event, details, cb) => { event.preventDefault(); const d = details.deviceList.find(isDeck); cb(d ? d.deviceId : ''); });

  tray = new Tray(icon('starting'));
  tray.on('click', () => { if (win && win.isVisible() && win.isFocused()) win.hide(); else showWindow(); });
  ipcMain.on('status', (_e, s) => { if (s.state === 'connected' && status.state !== 'connected') ytNeedPush = true; status = s; refreshMenu(); console.log(`[status] ${s.state}: ${s.text}`); });
  powerMonitor.on('resume', () => setTimeout(syncNow, 8000));       // after sleep the Bluetooth link needs a moment
  refreshMenu();

  if (!fs.existsSync(path.join(DIST, 'index.html'))) {
    status = { state: 'error', text: 'web app not built: run "npm run build" in the web folder' }; refreshMenu(); console.log('[status] ' + status.text); return;
  }
  baseUrl = await serve();
  console.log('[server] ' + baseUrl);
  try { createWindow(); } catch (e) { console.log('[error] createWindow: ' + e.stack); }
  if (app.isPackaged && !process.argv.includes('--startup') && Notification.isSupported()) new Notification({ title: 'remotwa is running', body: 'It lives in the tray (click the ^ arrow near the clock if you do not see the icon). Click the icon to open settings.', silent: true }).show();
  if (process.env.REMOTWA_SHOT) setTimeout(async () => { fs.writeFileSync(process.env.REMOTWA_SHOT, (await win.webContents.capturePage()).toPNG()); console.log('[shot] saved'); }, 9000);
});

// ---- numbers for the OLED widgets: PC stats every 3 s, YouTube every 10 min (and when the board connects) ----
const cpuSample = createCpuSampler();
const sendFrame = (frame) => (win ? win.webContents.executeJavaScript(`window.remotwaAgent ? window.remotwaAgent.sendData(${JSON.stringify(frame)}) : false`).catch(() => false) : Promise.resolve(false));
async function pcStatsTick() {
  const cpu = cpuSample(); if (cpu === null || status.state !== 'connected') return;
  await sendFrame(encodePcStats({ cpu, ram: ramPercent(), disk: await diskPercent(), gpu: null }));
}
const ytFile = () => path.join(app.getPath('userData'), 'youtube.json');
function ytLoad() { try { return JSON.parse(fs.readFileSync(ytFile(), 'utf8')); } catch { return {}; } }
function ytKey(s) { try { return s.apiKeyEnc ? safeStorage.decryptString(Buffer.from(s.apiKeyEnc, 'base64')) : ''; } catch { return ''; } }   // the key is encrypted with Windows' per-user protection (DPAPI)
let ytState = { at: 0, ok: false, error: '', result: null }, ytFrame = null, ytNeedPush = false, ytBusy = false;
async function ytRefresh() {
  if (ytBusy) return ytState; ytBusy = true;
  try {
    const s = ytLoad(); const r = await fetchYoutube({ apiKey: ytKey(s), channel: s.channel });
    ytFrame = encodeYoutube(r); ytState = { at: Date.now(), ok: true, error: '', result: { subs: r.subs, views: r.views, likes: r.likes, title: r.title } }; ytNeedPush = true;
    console.log('[youtube] ok: ' + r.subs + ' subscribers');
  } catch (e) { ytState = { at: Date.now(), ok: false, error: e.message, result: ytState.result }; console.log('[youtube] ' + e.message); }
  finally { ytBusy = false; }
  return ytState;
}
async function ytPush() { if (ytFrame && ytNeedPush && status.state === 'connected' && (await sendFrame(ytFrame))) ytNeedPush = false; }
ipcMain.handle('youtube:get', () => { const s = ytLoad(); return { channel: s.channel || '', hasKey: !!s.apiKeyEnc, encryptionOk: safeStorage.isEncryptionAvailable(), state: ytState }; });
ipcMain.handle('youtube:save', async (_e, { channel, apiKey }) => {
  const s = ytLoad(); s.channel = String(channel || '').trim().slice(0, 100);
  if (apiKey && String(apiKey).trim()) { if (!safeStorage.isEncryptionAvailable()) return { ok: false, error: 'Windows could not protect the key on this account' }; s.apiKeyEnc = safeStorage.encryptString(String(apiKey).trim()).toString('base64'); }
  if (apiKey === null) delete s.apiKeyEnc;                      // null = forget the key
  fs.mkdirSync(path.dirname(ytFile()), { recursive: true }); fs.writeFileSync(ytFile(), JSON.stringify(s)); return ytRefresh();
});
ipcMain.handle('youtube:refresh', () => ytRefresh());
app.whenReady().then(() => {
  setInterval(() => { void pcStatsTick(); void ytPush(); }, 3000);
  setInterval(() => { if (ytLoad().apiKeyEnc) void ytRefresh(); }, 10 * 60 * 1000);
  setTimeout(() => { if (ytLoad().apiKeyEnc) void ytRefresh(); }, 15000);
});

app.on('second-instance', showWindow);
app.on('before-quit', () => { quitting = true; if (server) server.close(); });
app.on('window-all-closed', (e) => e.preventDefault());           // stays in the tray
