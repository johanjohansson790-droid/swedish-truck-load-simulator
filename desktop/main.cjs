/**
 * Lastsimulator för Windows (Electron). Laddar spelets fristående HTML-fil (app/index.html) i ett eget
 * fönster. Inga nätverksanrop behövs; sparade scenarier och resultat ligger i appens egen lagring
 * (%APPDATA%\Lastsimulator).
 */
const { app, BrowserWindow, Menu, shell } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// Bärbara speldatorer har ofta två grafikkort (t.ex. Ryzen-processorns inbyggda Radeon och ett RTX-kort).
// Be Chromium om det kraftfulla kortet; spelet ber dessutom om "high-performance" när 3D-vyn skapas.
// Windows kan ändå välja: då anges kortet under Inställningar → System → Skärm → Grafik (visas i spelets inställningar).
app.commandLine.appendSwitch('force_high_performance_gpu');
// Grafikkortet får inte strypas när fönstret tappar fokus mitt i en körning
app.commandLine.appendSwitch('disable-renderer-backgrounding');

const APP_HTML = path.join(__dirname, 'app', 'index.html');
const APP_URL = pathToFileURL(APP_HTML).href;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let win = null;

  const createWindow = () => {
    win = new BrowserWindow({
      width: 1600,
      height: 900,
      minWidth: 1100,
      minHeight: 680,
      show: false,
      backgroundColor: '#0b1119',
      title: 'Lastsimulator',
      icon: path.join(__dirname, 'icon.png'),
      autoHideMenuBar: true,
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    win.once('ready-to-show', () => {
      win.maximize();
      win.show();
    });
    // Länkar till webben öppnas i standardwebbläsaren, aldrig i spelfönstret.
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//.test(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
    // Tillåt enbart navigering till spelets egen index.html (förhindrar att drag-and-drop av lokala filer ersätter spelet).
    win.webContents.on('will-navigate', (e, url) => {
      const base = url.split(/[?#]/)[0];
      if (base !== APP_URL) {
        e.preventDefault();
        if (/^https?:\/\//.test(url)) void shell.openExternal(url);
      }
    });
    void win.loadFile(APP_HTML);
  };

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { label: 'Arkiv', submenu: [{ role: 'quit', label: 'Avsluta' }] },
      {
        label: 'Visa',
        submenu: [
          { role: 'togglefullscreen', label: 'Helskärm' },
          { type: 'separator' },
          { role: 'zoomIn', label: 'Större text' },
          { role: 'zoomOut', label: 'Mindre text' },
          { role: 'resetZoom', label: 'Normal storlek' },
          { type: 'separator' },
          { role: 'reload', label: 'Ladda om' },
        ],
      },
    ]),
  );

  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app.whenReady().then(createWindow);
  app.on('window-all-closed', () => app.quit());
}
