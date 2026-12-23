const { app, BrowserWindow, ipcMain, session } = require('electron');
const http = require('node:http');
const path = require('node:path');

// Allow immediate Web Audio playback without requiring an extra gesture inside the desktop app
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const DEFAULT_REMOTE_PORT = 3840;
let remoteServer = null;
let remoteBridge = null;
let boundPort = DEFAULT_REMOTE_PORT;

async function startRemoteBridgeServer() {
  const { attachCabDeckRemoteBridge } = await import('./wsServer.mjs');
  const server = http.createServer((req, res) => {
    if (remoteBridge && remoteBridge.handleHttpRequest(req, res)) {
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'Not found' }));
  });

  remoteBridge = attachCabDeckRemoteBridge(server, { wsPath: '/ws/remote' });

  await new Promise((resolve) => {
    server.once('error', () => {
      // Fallback to any available LAN port if 3840 is already taken
      server.listen(0, '0.0.0.0', () => resolve());
    });
    server.listen(DEFAULT_REMOTE_PORT, '0.0.0.0', () => resolve());
  });

  const addr = server.address();
  boundPort = typeof addr === 'object' && addr ? addr.port : DEFAULT_REMOTE_PORT;
  remoteServer = server;
}

function createMainWindow() {
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 400,
    minHeight: 640,
    title: 'CabDeck',
    backgroundColor: '#0E1013',
    icon: path.join(__dirname, 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  // Prevent unexpected popup windows
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  win.loadFile(path.join(__dirname, 'dist', 'index.html'));
}

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'media' || permission === 'audioCapture');
  });

  await startRemoteBridgeServer();

  ipcMain.handle('cabdeck:get-remote-info', () => {
    if (!remoteBridge) return null;
    return remoteBridge.getInfo(boundPort);
  });

  ipcMain.handle('cabdeck:regenerate-pin', () => {
    if (!remoteBridge) return null;
    return remoteBridge.regeneratePin();
  });

  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('before-quit', () => {
  if (remoteServer) {
    try {
      remoteServer.close();
    } catch {
      // Ignore close error
    }
    remoteServer = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
