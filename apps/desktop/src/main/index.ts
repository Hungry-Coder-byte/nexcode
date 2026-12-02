import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, Menu, nativeTheme, session, shell } from 'electron';
import { APP_ID } from '@nexcode/shared';
import { EVENTS } from '../shared/ipc.js';
import { Engine } from './engine.js';
import { registerIpc } from './ipc.js';
import { initLogging, logger } from './logger.js';
import { applyPathOverrides } from './paths.js';
import { Previews, registerPreviewScheme } from './preview.js';
import { PREVIEW_SCHEME } from './preview-policy.js';
import { Terminals } from './terminal.js';
import { Updater } from './updater.js';

const here = path.dirname(fileURLToPath(import.meta.url));

applyPathOverrides();
initLogging();
app.setAppUserModelId(APP_ID);
registerPreviewScheme();

let mainWindow: BrowserWindow | undefined;
const send = (channel: string, ...args: unknown[]): void => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, ...args);
};

const engine = new Engine({
  event: (sessionId, event) => send(EVENTS.agentEvent, sessionId, event),
  permission: (prompt) => {
    send(EVENTS.permission, prompt);
    if (mainWindow && !mainWindow.isFocused()) mainWindow.flashFrame(true);
  },
  permissionResolved: (requestId) => send(EVENTS.permissionResolved, requestId),
});
const terminals = new Terminals(
  (id, data) => send(EVENTS.terminalData, id, data),
  (id, code) => send(EVENTS.terminalExit, id, code),
);
const previews = new Previews();
const updater = new Updater((s) => send(EVENTS.updateStatus, s));

const isDev = !app.isPackaged && Boolean(process.env.ELECTRON_RENDERER_URL);

/** Strict CSP. Monaco needs blob: workers and inline styles; no remote code is ever loaded. */
function contentSecurityPolicy(): string {
  const dev = isDev ? ` ${process.env.ELECTRON_RENDERER_URL ?? ''} ws://localhost:*` : '';
  return [
    `default-src 'self'${dev}`,
    `script-src 'self'${isDev ? " 'unsafe-inline'" : ''}${dev}`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' data: blob:`,
    `font-src 'self' data:`,
    `worker-src 'self' blob:`,
    `connect-src 'self'${dev}`,
    // Live previews of project files, always in a sandboxed frame.
    `frame-src ${PREVIEW_SCHEME}:`,
    `object-src 'none'`,
    `base-uri 'none'`,
    `form-action 'none'`,
    `frame-ancestors 'none'`,
  ].join('; ');
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: 'Nexcode',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b0d12' : '#ffffff',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: path.join(here, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: true,
    },
  });
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('closed', () => (mainWindow = undefined));

  // Never navigate away from the app or open new windows; external links go to the browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    const allowed = isDev
      ? url.startsWith(process.env.ELECTRON_RENDERER_URL ?? '')
      : url.startsWith('file://');
    if (!allowed) {
      e.preventDefault();
      if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    }
  });
  mainWindow.webContents.on('render-process-gone', (_e, d) => logger.error('renderer gone', d));

  if (isDev && process.env.ELECTRON_RENDERER_URL)
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void mainWindow.loadFile(path.join(here, '../renderer/index.html'));
}

function buildMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

void app.whenReady().then(() => {
  previews.init();
  session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
    // Preview pages carry their own policy (see preview-policy.ts).
    if (details.url.startsWith(`${PREVIEW_SCHEME}:`)) return cb({});
    cb({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [contentSecurityPolicy()],
      },
    });
  });
  // The renderer needs no device permissions.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) =>
    cb(permission === 'clipboard-sanitized-write'),
  );
  registerIpc({ engine, terminals, updater, previews, window: () => mainWindow });
  buildMenu();
  createWindow();
  logger.info(`Nexcode ${app.getVersion()} started (${process.platform} ${process.arch})`);
  updater.start();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

process.on('uncaughtException', (err) => {
  logger.error('uncaught exception', err);
  send(EVENTS.error, err.message);
});
process.on('unhandledRejection', (reason) => {
  logger.error('unhandled rejection', reason);
  send(EVENTS.error, reason instanceof Error ? reason.message : String(reason));
});

let quitting = false;
app.on('before-quit', (e) => {
  if (quitting) return;
  e.preventDefault();
  quitting = true;
  terminals.killAll();
  void Promise.allSettled([engine.disposeAll(), updater.installOnQuit()]).finally(() => app.quit());
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
