/**
 * PrintSilo: "Ask ChatGPT" for a model. Copies the model file to the clipboard as a file
 * (like Cmd-C in Finder), opens ChatGPT (the Mac app when installed, otherwise
 * chatgpt.com) and says to paste it. ChatGPT can then inspect or modify the mesh and hand
 * back a new file.
 *
 * Main process only: require('./ask-chatgpt').installMain(require('electron')) before the
 * IPC handlers are registered. Adds the item to the model context menu without touching
 * upstream code, and answers 'printsilo-ask-chatgpt' for buttons in the page.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { pathToFileURL } = require('url');

const MESH_EXT = new Set(['.stl', '.3mf', '.obj', '.ply', '.step', '.stp', '.igs', '.iges']);
const CHATGPT_APPS = ['/Applications/ChatGPT.app', path.join(require('os').homedir(), 'Applications/ChatGPT.app')];
const CHATGPT_URL = 'https://chatgpt.com/';
const MENU_ANCHORS = ['Open in Slicer', 'Open File', 'Open Directory'];

function isAskable(filePath) {
  if (typeof filePath !== 'string' || !filePath || filePath.includes('::')) return false;
  return MESH_EXT.has(path.extname(filePath).toLowerCase());
}

function escapeXml(value) {
  return String(value).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
}

/**
 * Windows: Electron cannot write a file list, Windows PowerShell can. The path travels in an
 * environment variable, so no file name can be read as a command.
 */
function copyFileOnWindows(filePath) {
  return new Promise((resolve) => {
    execFile('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-STA', '-Command',
      '$ErrorActionPreference = "Stop"; Set-Clipboard -LiteralPath $env:PRINTSILO_CLIPBOARD_FILE'
    ], {
      windowsHide: true,
      timeout: 15000,
      env: { ...process.env, PRINTSILO_CLIPBOARD_FILE: filePath }
    }, (error) => resolve(!error));
  });
}

/** Put the file on the clipboard the way Finder and Explorer do, so apps paste it as an attachment. */
async function copyFileToClipboard(clipboard, filePath) {
  if (process.platform === 'darwin') {
    const plist = '<?xml version="1.0" encoding="UTF-8"?>'
      + '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">'
      + `<plist version="1.0"><array><string>${escapeXml(filePath)}</string></array></plist>`;
    clipboard.clear();
    clipboard.writeBuffer('NSFilenamesPboardType', Buffer.from(plist, 'utf8'));
    return true;
  }
  if (process.platform === 'win32') {
    if (await copyFileOnWindows(filePath)) return true;
    clipboard.writeText(filePath);
    return false;
  }
  clipboard.writeBuffer('text/uri-list', Buffer.from(`${pathToFileURL(filePath).href}\r\n`, 'utf8'));
  return true;
}

async function openChatGPT(shell) {
  const app = process.platform === 'darwin' ? CHATGPT_APPS.find((p) => fs.existsSync(p)) : null;
  if (app) {
    const error = await shell.openPath(app);
    if (!error) return 'ChatGPT';
  }
  await shell.openExternal(CHATGPT_URL);
  return 'chatgpt.com';
}

function installMain(electron) {
  const { ipcMain, Menu, clipboard, shell, Notification } = electron || {};
  if (!ipcMain || !Menu || !clipboard || !shell) return;

  async function askChatGPT(filePath) {
    if (!isAskable(filePath)) return { ok: false, error: 'Only model files on disk can be sent (extract zip entries first).' };
    if (!fs.existsSync(filePath)) return { ok: false, error: 'File not found.' };
    const asFile = await copyFileToClipboard(clipboard, filePath);
    const target = await openChatGPT(shell);
    const name = path.basename(filePath);
    const body = asFile
      ? `${name} is on the clipboard. Press ${process.platform === 'darwin' ? '⌘V' : 'Ctrl+V'} in ${target}, then describe the change.`
      : `The path of ${name} is on the clipboard. Attach the file in ${target}, then describe the change.`;
    try {
      if (Notification && Notification.isSupported()) new Notification({ title: 'Ask ChatGPT', body, silent: true }).show();
    } catch (_) { /* notification is a nicety */ }
    return { ok: true, target, asFile, message: body };
  }

  // Remember which model the context menu is being built for.
  let menuPaths = [];
  const handle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) => {
    if (channel !== 'show-context-menu') return handle(channel, listener);
    return handle(channel, (event, identifier, ...rest) => {
      const paths = identifier && typeof identifier === 'object' && !Array.isArray(identifier)
        ? (identifier.filePaths || [])
        : (Array.isArray(identifier) ? identifier : [identifier]);
      menuPaths = paths.filter(Boolean);
      return listener(event, identifier, ...rest);
    });
  };

  const build = Menu.buildFromTemplate.bind(Menu);
  Menu.buildFromTemplate = (template) => {
    try {
      const filePath = menuPaths.length === 1 ? menuPaths[0] : null;
      const isModelMenu = Array.isArray(template)
        && template.some((item) => item && MENU_ANCHORS.includes(item.label));
      if (isModelMenu && isAskable(filePath)) {
        menuPaths = [];
        const anchor = MENU_ANCHORS.map((label) => template.findIndex((item) => item && item.label === label)).find((i) => i >= 0);
        const next = template.slice();
        next.splice(anchor + 1, 0, { label: 'Ask ChatGPT…', click: () => askChatGPT(filePath) });
        return build(next);
      }
    } catch (e) {
      console.error('[ask-chatgpt] menu hook failed:', e);
    }
    return build(template);
  };

  handle('printsilo-ask-chatgpt', (_event, filePath) => askChatGPT(filePath));
}

module.exports = { installMain, isAskable, copyFileOnWindows };
