// The floating tools: a small window with the Sculpt and Wet brushes and the camera, kept on top of CharaStudio (full screen too, as
// long as it's a borderless window). It never takes the focus, so Studio's keys keep working while it's used.
const { BrowserWindow, screen } = require('electron');
const path = require('path');

const WIDTH = 264;

/**
 * @param main the app's window (the tools close with it)
 * @param o { icon, zoom(): number, load(): state, save(patch), devUrl }
 */
function register(ipcMain, main, o) {
  let win = null;
  let size = { width: WIDTH, height: 420 };
  let grab = null; // dragging: the pointer's place inside the window

  const tell = () => !main.isDestroyed() && main.webContents.send('tools:changed', !!win);
  const fits = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && screen.getAllDisplays().some(({ workArea: a }) => p.x + 60 < a.x + a.width && p.x + size.width - 60 > a.x && p.y >= a.y - 4 && p.y + 30 < a.y + a.height);
  const place = (p) => win.setBounds({ x: Math.round(p.x), y: Math.round(p.y), width: size.width, height: size.height });

  function open() {
    if (win) return;
    size = { width: Math.round(WIDTH * o.zoom()), height: size.height };
    const saved = o.load().toolsPos;
    const a = screen.getDisplayMatching(main.getBounds()).workArea;
    const at = fits(saved) ? saved : { x: a.x + 24, y: a.y + 90 };
    win = new BrowserWindow({
      ...size,
      x: Math.round(at.x),
      y: Math.round(at.y),
      frame: false,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      focusable: false,
      show: false,
      alwaysOnTop: true,
      title: 'Keyframe Studio tools',
      icon: o.icon,
      backgroundColor: o.load().titleBar?.color ?? '#17181d',
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, zoomFactor: o.zoom() },
    });
    win.setAlwaysOnTop(true, 'screen-saver'); // over full-screen windows too
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e, url) => url !== win?.webContents.getURL() && e.preventDefault()); // (it reloads itself for a new theme)
    win.on('closed', () => {
      win = null;
      grab = null;
      tell();
    });
    win.once('ready-to-show', () => win && win.showInactive());
    if (o.devUrl) win.loadURL(`${o.devUrl}?tools=1`);
    else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), { query: { tools: '1' } });
    tell();
    // one screen: the app makes room for Studio
    if (screen.getAllDisplays().length === 1) main.minimize();
  }

  const fromTools = (e) => win && e.sender === win.webContents;
  ipcMain.handle('tools:open', (_e, on) => {
    if (on) open();
    else if (win) win.close();
    return !!win && !!on;
  });
  ipcMain.handle('tools:isOpen', () => !!win);
  ipcMain.handle('tools:height', (e, h) => {
    if (!fromTools(e) || !Number.isFinite(h)) return;
    const [x, y] = win.getPosition();
    size = { width: Math.round(WIDTH * o.zoom()), height: Math.round(Math.max(30, Math.min(900, h * o.zoom()))) };
    place({ x, y });
  });
  // moved by its header: a window that never has the focus doesn't follow Windows' own dragging until it's let go
  ipcMain.handle('tools:drag', (e, phase) => {
    if (!fromTools(e)) return;
    const c = screen.getCursorScreenPoint();
    const [x, y] = win.getPosition();
    if (phase === 'start') grab = { x: c.x - x, y: c.y - y };
    else if (grab) {
      const to = { x: c.x - grab.x, y: c.y - grab.y };
      if (phase === 'move') place(to);
      else {
        grab = null;
        if (fits({ x, y })) o.save({ toolsPos: { x, y } });
      }
    }
  });
  ipcMain.handle('tools:showApp', (e) => {
    if (!fromTools(e) || main.isDestroyed()) return;
    if (main.isMinimized()) main.restore();
    main.show();
    main.focus();
  });
  main.on('closed', () => win && win.destroy());
}

module.exports = { register };
