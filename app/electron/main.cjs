// Electron shell for Keyframe Studio. The UI is a plain web app; this just gives it its own window.
const { app, BrowserWindow, ipcMain, shell, protocol, nativeImage, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

// The app is called Keyframe Studio (it was Studio EX). Keep the data folder it has always used
// (%APPDATA%\studio-ex: window position, settings, logs) so nothing is lost by the rename.
const dataDir = path.join(app.getPath('appData'), 'studio-ex');
// development: KF_USER_DATA runs a second copy with its own settings (theme checks without touching yours)
app.setPath('userData', process.env.KF_USER_DATA && path.isAbsolute(process.env.KF_USER_DATA) ? process.env.KF_USER_DATA : dataDir);
app.setName('Keyframe Studio');
if (process.platform === 'win32') app.setAppUserModelId('KeyframeStudio');
const APP_ICON = path.join(__dirname, '..', 'build', 'icon.ico');

// sximg://thumb/?p=<absolute path> → downscaled JPEG thumbnail of a Studio scene/pose PNG.
// Restricted to .png files inside a UserData\studio folder so the renderer can't read arbitrary files.
// Keyframe Studio is a companion window: it must keep painting and updating while CharaStudio has focus or
// covers it. Chromium's occlusion detection otherwise stops painting it (blank window, frozen playhead).
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
// Development/tests: KF_DEBUG_PORT=9333 opens Chromium's remote debugging on localhost (the stress test reads
// the renderer's frame timings through it). Never on by default.
if (/^\d{4,5}$/.test(process.env.KF_DEBUG_PORT || '')) {
  app.commandLine.appendSwitch('remote-debugging-port', process.env.KF_DEBUG_PORT);
  app.commandLine.appendSwitch('remote-debugging-address', '127.0.0.1');
}

protocol.registerSchemesAsPrivileged([{ scheme: 'sximg', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const thumbCache = new Map();

function thumbHandler(request) {
  try {
    const p = new URL(request.url).searchParams.get('p') || '';
    const norm = path.normalize(p);
    // Local drive paths only (a \\server\share path would make Windows send credentials to that server),
    // a .png inside a UserData\studio folder, one of Keyframe Studio's cached pose / item / map pictures
    // (UserData\StudioEX\pose-thumbs\*.jpg, item-thumbs\*.jpg, map-thumbs\*.jpg), or a Studio background / frame
    // picture (UserData\bg, UserData\frame: .png / .jpg) — checked again after resolving junctions/symlinks.
    const allowed = (f) =>
      /^[a-z]:\\/i.test(f) &&
      ((/\.png$/i.test(f) && /[\\/]userdata[\\/](studio|chara|coordinate)[\\/]/i.test(f)) ||
        (/\.jpg$/i.test(f) && /[\\/]userdata[\\/]studioex[\\/](pose|item|map)-thumbs[\\/]/i.test(f)) ||
        (/\.(png|jpe?g)$/i.test(f) && /[\\/]userdata[\\/](bg|frame)[\\/][^\\/]+$/i.test(f)));
    if (!path.isAbsolute(norm) || !allowed(norm)) return new Response('forbidden', { status: 403 });
    if (!allowed(fs.realpathSync(norm))) return new Response('forbidden', { status: 403 });
    const stat = fs.statSync(norm);
    // item and map pictures are already small: sent as they are
    if (/[\\/](item|map)-thumbs[\\/]/i.test(norm)) return new Response(fs.readFileSync(norm), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-cache' } });
    // frames are see-through: kept as PNG so their clear parts stay clear
    const keepAlpha = /[\\/]userdata[\\/]frame[\\/]/i.test(norm);
    const key = `${norm}|${stat.mtimeMs}`;
    let buf = thumbCache.get(key);
    if (!buf) {
      const img = nativeImage.createFromPath(norm);
      if (img.isEmpty()) return new Response('not an image', { status: 415 });
      const small = img.resize({ width: 384, quality: 'good' });
      buf = keepAlpha ? small.toPNG() : small.toJPEG(82);
      if (thumbCache.size > 600) thumbCache.delete(thumbCache.keys().next().value);
      thumbCache.set(key, buf);
    }
    return new Response(buf, { headers: { 'content-type': keepAlpha ? 'image/png' : 'image/jpeg', 'cache-control': 'max-age=3600' } });
  } catch {
    return new Response('not found', { status: 404 });
  }
}

const stateFile = path.join(app.getPath('userData'), 'window-state.json');

function loadState() {
  try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return {}; }
}

// Mini mode: the full window's layout while the window is a small always-on-top timeline strip (null otherwise).
let miniFrom = null;

// Interface size (Settings › Appearance): the page's zoom; the window buttons' strip follows the header's height.
const clampZoom = (f) => (Number.isFinite(f) ? Math.max(0.75, Math.min(1.3, f)) : 1);
let zoom = 1;
const headerH = () => Math.round((miniFrom ? 38 : 47) * zoom);

function saveState(win) {
  if (win.isDestroyed()) return;
  const prev = loadState();
  // in mini mode the full layout is what's kept (the app opens full next time); the strip's own place is kept too
  const s = miniFrom
    ? { bounds: miniFrom.bounds, maximized: miniFrom.maximized, alwaysOnTop: miniFrom.onTop, miniBounds: win.getNormalBounds() }
    : { bounds: win.getNormalBounds(), maximized: win.isMaximized(), alwaysOnTop: win.isAlwaysOnTop(), miniBounds: prev.miniBounds };
  s.titleBar = prev.titleBar;
  s.zoom = prev.zoom;
  s.toolsPos = prev.toolsPos;
  try { fs.writeFileSync(stateFile, JSON.stringify(s)); } catch { /* ignore */ }
}

function createWindow() {
  const state = loadState();
  zoom = clampZoom(state.zoom);
  // Saved position on a monitor that's no longer connected: fall back to the default placement.
  if (state.bounds) {
    const { screen } = require('electron');
    const b = state.bounds;
    const visible = screen.getAllDisplays().some(({ workArea: a }) => b.x + 80 < a.x + a.width && b.x + b.width - 80 > a.x && b.y >= a.y - 10 && b.y + 40 < a.y + a.height);
    if (!visible) delete state.bounds;
  }
  const win = new BrowserWindow({
    width: 1400,
    height: 820,
    ...(state.bounds || {}),
    minWidth: 900,
    minHeight: 500,
    backgroundColor: state.titleBar?.color ?? '#15161a',
    title: 'Keyframe Studio',
    icon: APP_ICON,
    autoHideMenuBar: true,
    // No Windows title bar: the app's own header is the title bar (drag it to move the window, double-click to
    // maximize) and Windows draws minimize / maximize / close inside it in the app's colours — keeping its
    // snap layouts on the maximize button. Height and colours match .header in styles.css.
    titleBarStyle: 'hidden',
    // colours follow the app's theme (window:titleBarColors), remembered so the next start opens in them
    titleBarOverlay: { color: state.titleBar?.color ?? '#17181d', symbolColor: state.titleBar?.symbol ?? '#b4b8c4', height: headerH() },
    alwaysOnTop: !!state.alwaysOnTop,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      zoomFactor: zoom,
    },
  });
  if (state.maximized) win.maximize();

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) win.loadURL(devUrl);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));

  // Surface renderer problems in the terminal (a blank window is otherwise impossible to diagnose).
  win.webContents.on('console-message', (_e, level, message, line, source) => {
    if (level >= 2) console.error(`[renderer] ${message} (${source}:${line})`);
  });
  win.webContents.on('render-process-gone', (_e, d) => console.error('[renderer] process gone:', d.reason));
  win.webContents.on('did-fail-load', (_e, code, desc, url) => console.error('[renderer] failed to load', url, code, desc));
  win.webContents.on('did-finish-load', () => {
    setTimeout(() => {
      win.webContents
        .executeJavaScript(
          '(() => { const r = document.getElementById("root"); if (!r) return "no root"; const a = r.firstElementChild; const cs = getComputedStyle(document.body); const as = a ? getComputedStyle(a) : null;' +
            ' return r.childElementCount + " root children, " + document.body.innerText.length + " chars | body color " + cs.color + " bg " + cs.backgroundColor + " | first child ." + (a && a.className) + " display " + (as && as.display) + " size " + (a && a.getBoundingClientRect().width) + "x" + (a && a.getBoundingClientRect().height) + " | sheets " + document.styleSheets.length + " | text: " + document.body.innerText.slice(0, 120).replace(/\\n/g, " / "); })()',
        )
        .then((r) => {
          console.log('[renderer] mounted:', r);
          // Debug aid: STUDIOEX_CAPTURE=<file.png> saves what the renderer actually painted.
          if (process.env.STUDIOEX_CAPTURE)
            win.webContents.capturePage().then((img) => fs.writeFileSync(process.env.STUDIOEX_CAPTURE, img.toPNG()));
        })
        .catch((err) => console.error('[renderer] probe failed', err));
    }, 2500);
  });

  // Links open in the real browser — web links only (never file:, ms-*, or other protocol handlers).
  const isWeb = (url) => /^https?:\/\//i.test(url) && !/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/i.test(url);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isWeb(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // Never navigate the app window away (a PNG dropped on it would otherwise replace the whole UI).
  win.webContents.on('will-navigate', (e, url) => {
    const appUrl = devUrl || require('url').pathToFileURL(path.join(__dirname, '..', 'dist', 'index.html')).href;
    const own = url.split('#')[0].startsWith(appUrl);
    if (own) return;
    e.preventDefault();
    if (isWeb(url)) shell.openExternal(url);
  });
  win.on('close', () => saveState(win));

  ipcMain.handle('window:setAlwaysOnTop', (_e, on) => { win.setAlwaysOnTop(!!on); saveState(win); return win.isAlwaysOnTop(); });
  ipcMain.handle('window:getAlwaysOnTop', () => win.isAlwaysOnTop());
  // the theme changed: Windows' minimize / maximize / close take the header's colours
  ipcMain.handle('window:titleBarColors', (_e, c) => {
    const hex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
    if (!c || !hex(c.color) || !hex(c.symbol)) return false;
    try { win.setTitleBarOverlay({ color: c.color, symbolColor: c.symbol }); } catch { return false; }
    win.setBackgroundColor(c.color);
    const st = loadState();
    if (st.titleBar?.color !== c.color || st.titleBar?.symbol !== c.symbol) {
      st.titleBar = { color: c.color, symbol: c.symbol };
      try { fs.writeFileSync(stateFile, JSON.stringify(st)); } catch { /* ignore */ }
    }
    return true;
  });
  // Mini mode: a small strip (just the timeline) kept on top of other windows; off puts the full window back
  ipcMain.handle('window:mini', (_e, on) => {
    const { screen } = require('electron');
    if (on && !miniFrom) {
      miniFrom = { bounds: win.getNormalBounds(), maximized: win.isMaximized(), onTop: win.isAlwaysOnTop() };
      if (win.isMaximized()) win.unmaximize();
      win.setMinimumSize(480, 170);
      const saved = loadState().miniBounds;
      const onScreen = (b) => b && [b.x, b.y, b.width, b.height].every(Number.isFinite) && screen.getAllDisplays().some(({ workArea: a }) => b.x + 80 < a.x + a.width && b.x + b.width - 80 > a.x && b.y >= a.y - 10 && b.y + 40 < a.y + a.height);
      const a = screen.getDisplayMatching(miniFrom.bounds).workArea;
      const h = 280;
      const w = Math.min(miniFrom.bounds.width, a.width);
      const b = onScreen(saved) ? saved : { width: w, height: h, x: Math.max(a.x, Math.min(miniFrom.bounds.x, a.x + a.width - w)), y: a.y + a.height - h };
      win.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) });
      win.setAlwaysOnTop(true);
      try { win.setTitleBarOverlay({ height: headerH() }); } catch { /* older Electron */ }
    } else if (!on && miniFrom) {
      const st = loadState();
      st.miniBounds = win.getNormalBounds();
      try { fs.writeFileSync(stateFile, JSON.stringify(st)); } catch { /* ignore */ }
      const from = miniFrom;
      miniFrom = null;
      win.setMinimumSize(900, 500);
      try { win.setTitleBarOverlay({ height: headerH() }); } catch { /* older Electron */ }
      win.setBounds(from.bounds);
      if (from.maximized) win.maximize();
      win.setAlwaysOnTop(from.onTop);
    }
    return !!miniFrom;
  });
  // Electron's own Ctrl+= / Ctrl+- / Ctrl+0 would zoom past the chosen size (and leave the window buttons' strip
  // the wrong height): put it back
  win.webContents.on('before-input-event', (_e, input) => {
    if (!input.control || input.type !== 'keyDown') return;
    setTimeout(() => {
      if (!win.isDestroyed() && Math.abs(win.webContents.getZoomFactor() - zoom) > 0.001) win.webContents.setZoomFactor(zoom);
    }, 60);
  });
  win.webContents.on('zoom-changed', () => setTimeout(() => !win.isDestroyed() && win.webContents.setZoomFactor(zoom), 0));
  ipcMain.handle('window:zoom', (_e, f) => {
    const z = clampZoom(Number(f));
    if (z !== zoom || win.webContents.getZoomFactor() !== z) {
      zoom = z;
      win.webContents.setZoomFactor(z);
      try { win.setTitleBarOverlay({ height: headerH() }); } catch { /* older Electron */ }
      const st = loadState();
      st.zoom = z;
      try { fs.writeFileSync(stateFile, JSON.stringify(st)); } catch { /* ignore */ }
    }
    return zoom;
  });
  // the floating Sculpt, Wet and Camera tools over CharaStudio
  require('./tools.cjs').register(ipcMain, win, {
    icon: APP_ICON,
    devUrl,
    zoom: () => zoom,
    load: loadState,
    save: (patch) => {
      try { fs.writeFileSync(stateFile, JSON.stringify({ ...loadState(), ...patch })); } catch { /* ignore */ }
    },
  });
  ipcMain.handle('window:getBounds', () => win.getNormalBounds());
  ipcMain.handle('window:setBounds', (_e, b) => {
    // only onto a connected screen (a saved layout from another monitor setup falls back to the current size)
    const { screen } = require('electron');
    const ok = b && [b.x, b.y, b.width, b.height].every(Number.isFinite) && screen.getAllDisplays().some(({ workArea: a }) => b.x + 80 < a.x + a.width && b.x + b.width - 80 > a.x && b.y >= a.y - 10 && b.y + 40 < a.y + a.height);
    if (!ok) return false;
    if (win.isMaximized()) win.unmaximize();
    win.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.max(900, Math.round(b.width)), height: Math.max(500, Math.round(b.height)) });
    return true;
  });
  // the renderer only gets the path the user picked (Studio reads and copies the file itself)
  // open a folder in Explorer — only an existing local directory (never a file, so nothing gets executed)
  // show a scene file in Explorer, selected — only an existing local .png (Explorer just highlights it; nothing runs)
  ipcMain.handle('shell:showItem', (_e, p) => {
    try {
      if (typeof p === 'string' && /^[a-z]:[\\/]/i.test(p) && /\.png$/i.test(p) && fs.statSync(p).isFile()) {
        shell.showItemInFolder(p);
        return '';
      }
    } catch {
      /* missing */
    }
    return 'not a scene file';
  });
  // a mod's website (from its manifest, or someone's shared scene): web pages only, opened in the browser
  ipcMain.handle('shell:openUrl', (_e, u) => {
    try {
      const url = new URL(String(u));
      if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password && String(u).length <= 500) return shell.openExternal(url.href).then(() => true);
    } catch {
      /* not a URL */
    }
    return false;
  });
  ipcMain.handle('shell:openFolder', (_e, p) => {
    try {
      if (typeof p === 'string' && /^[a-z]:[\\/]/i.test(p) && fs.statSync(p).isDirectory()) return shell.openPath(p);
    } catch {
      /* missing */
    }
    return 'not a folder';
  });
  // The bridge only accepts connections that present its token (it writes it to our data folder when Studio starts):
  // read fresh each time, so it works when Studio starts after the app
  ipcMain.handle('bridge:token', () => {
    try {
      return fs.readFileSync(path.join(dataDir, 'bridge-token'), 'utf8').trim(); // where the bridge writes it, whatever folder this copy uses
    } catch {
      return '';
    }
  });
  // audio: any kind the window can decode; the renderer gets the path, and may then read that one file's bytes
  // (to turn it into a WAV) — nothing else
  let pickedAudio = null;
  const AUDIO_EXTS = ['wav', 'mp3', 'ogg', 'oga', 'opus', 'flac', 'm4a', 'aac', 'mp4', 'webm', 'weba', 'wma', 'aif', 'aiff'];
  ipcMain.handle('dialog:openAudio', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Choose an audio file',
      filters: [{ name: 'Audio', extensions: AUDIO_EXTS }],
      properties: ['openFile'],
    });
    pickedAudio = r.canceled ? null : r.filePaths[0] ?? null;
    return pickedAudio;
  });
  ipcMain.handle('audio:readPicked', (_e, p) => {
    if (!pickedAudio || typeof p !== 'string' || path.resolve(p) !== path.resolve(pickedAudio)) throw new Error('Pick the file first');
    if (!/^[a-z]:[\\/]/i.test(p)) throw new Error('Only files on this PC');
    const st = fs.statSync(p);
    if (!st.isFile() || st.size > 1024 * 1024 * 1024) throw new Error('That file is too big');
    const b = fs.readFileSync(p);
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  });
  // a WAV the window made (a converted file, a voice-over): only into our own folder, only WAV data
  const wavDir = path.join(app.getPath('userData'), 'audio-made');
  try {
    // made more than a day ago: Studio has its own copy in UserData/audio by now
    for (const f of fs.readdirSync(wavDir)) {
      const full = path.join(wavDir, f);
      if (Date.now() - fs.statSync(full).mtimeMs > 86400000) fs.unlinkSync(full);
    }
  } catch {
    /* no folder yet */
  }
  ipcMain.handle('audio:saveWav', (_e, name, bytes) => {
    const buf = Buffer.from(bytes);
    if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Not a WAV');
    const safe = String(name || 'Audio').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').replace(/^\.+/, '').trim().slice(0, 100) || 'Audio';
    fs.mkdirSync(wavDir, { recursive: true });
    let file = path.join(wavDir, safe + '.wav');
    for (let n = 2; fs.existsSync(file); n++) file = path.join(wavDir, `${safe} (${n}).wav`);
    fs.writeFileSync(file, buf);
    return file;
  });
  // save a picture the window made (the storyboard): the user picks where; only PNG data is written
  ipcMain.handle('dialog:savePng', async (_e, name, dataUrl) => {
    const m = typeof dataUrl === 'string' && /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!m) throw new Error('Not a PNG picture');
    const safe = String(name || 'Storyboard').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').slice(0, 120) || 'Storyboard';
    const r = await dialog.showSaveDialog(win, { title: 'Save the storyboard', defaultPath: path.join(app.getPath('pictures'), safe + '.png'), filters: [{ name: 'PNG picture', extensions: ['png'] }] });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, Buffer.from(m[1], 'base64'));
    return r.filePath;
  });
  ipcMain.handle('dialog:openImage', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Choose an image', filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg'] }], properties: ['openFile'] });
    return r.canceled ? null : r.filePaths[0] ?? null;
  });
}

app.whenReady().then(() => {
  protocol.handle('sximg', thumbHandler);
  require('./log.cjs').register(ipcMain);
  require('./translate.cjs').register(ipcMain);
  require('./setup.cjs').register(ipcMain);
  require('./packages.cjs').register();
  require('./updates.cjs').register(ipcMain);
  createWindow();
});
app.on('window-all-closed', () => app.quit());
app.on('child-process-gone', (_e, d) => console.error('[electron] child process gone:', d.type, d.reason));
