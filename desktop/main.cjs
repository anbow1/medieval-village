// Medieval Village for Windows (and any other desktop): the whole game in one program. The built web game
// lies in `game/` beside this file and is served to the window under app://game/, a secure origin of its own,
// so WebGPU works, nothing is fetched from the internet, and saves stay in the user's profile.
const { app, BrowserWindow, Menu, protocol, screen, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, 'game');
const START = 'app://game/index.html';
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary',
  '.ktx2': 'image/ktx2', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.woff2': 'font/woff2',
};

app.setName('Medieval Village');
Menu.setApplicationMenu(null);
// A laptop with two graphics chips gives the game the strong one
app.commandLine.appendSwitch('force_high_performance_gpu');
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } },
]);

/** A file of the game; nothing outside its folder. */
async function serve(request) {
  const file = path.normalize(path.join(ROOT, decodeURIComponent(new URL(request.url).pathname)));
  if (file !== ROOT && !file.startsWith(ROOT + path.sep)) return new Response('', { status: 403 });
  try {
    const body = await fs.promises.readFile(file);
    return new Response(body, { headers: { 'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream' } });
  } catch {
    return new Response('', { status: 404 });
  }
}

// The window as it was left: full screen or not
const memory = () => path.join(app.getPath('userData'), 'window.json');
function wasWindowed() {
  try {
    return JSON.parse(fs.readFileSync(memory(), 'utf8')).windowed === true;
  } catch {
    return false;
  }
}
function remember(windowed) {
  try {
    fs.writeFileSync(memory(), JSON.stringify({ windowed }));
  } catch {
    // The next start is full screen again; nothing else is lost
  }
}

let win = null;

function open() {
  const area = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width: Math.min(1600, area.width),
    height: Math.min(900, area.height),
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#1b2740',
    icon: path.join(__dirname, 'icon.png'),
    title: 'Medieval Village',
    show: false,
    fullscreen: !wasWindowed(),
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: true },
  });
  win.once('ready-to-show', () => win.show());
  win.on('enter-full-screen', () => remember(false));
  win.on('leave-full-screen', () => remember(true));
  win.on('closed', () => {
    win = null;
  });
  // F11 or Alt+Enter: full screen; Ctrl+Shift+I: the developer tools (for reports).
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11' || (input.alt && input.key === 'Enter')) win.setFullScreen(!win.isFullScreen());
    else if (input.control && input.shift && input.key.toLowerCase() === 'i') win.webContents.toggleDevTools();
    else return;
    event.preventDefault();
  });
  // Links out of the game open in the browser; the window itself never leaves the game.
  const outside = (url) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
  };
  win.webContents.setWindowOpenHandler(({ url }) => {
    outside(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith('app://game/')) return;
    event.preventDefault();
    outside(url);
  });
  // The page died (a graphics driver restarted, no memory): start it again, but not for ever
  let restarts = 0;
  win.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit' || restarts++ >= 2) return;
    void win?.loadURL(START);
  });
  void win.loadURL(START + (process.env.MEDIEVAL_VILLAGE_QUERY ?? ''));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
  app.whenReady().then(() => {
    protocol.handle('app', serve);
    open();
  });
  app.on('window-all-closed', () => app.quit());
}
