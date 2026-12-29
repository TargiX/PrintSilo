/**
 * PrintSilo: anonymous usage counts on stats.phosphene.cc (self-hosted Umami).
 *
 * Main process only: require('./printsilo-analytics').installMain(require('electron')).
 *
 * What is sent, and only from the packaged app:
 * - a launch (page "/app/<version>"), and the same once a day while the app stays open;
 * - "install" once, on the first launch.
 * Each carries a random installation ID made on this computer, the app version, the system
 * version from the user agent, the language and the screen size. Never paths, file or
 * model names, tags, printers or anything from the library. Umami keeps no IP address.
 *
 * Off switch: Settings > "Share anonymous usage counts", the same box in the Windows
 * installer, or PRINTSILO_NO_ANALYTICS=1.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ENDPOINT = 'https://stats.phosphene.cc/api/send';
const WEBSITE_ID = '22bc17d0-0385-432d-9e4f-ef852ea66fbf'; // "PrintSilo macOS"
const HOSTNAMES = { darwin: 'printsilo.mac', win32: 'printsilo.win', linux: 'printsilo.linux' }; // analytics labels, not servers
const DAY_MS = 24 * 60 * 60 * 1000;
const START_DELAY_MS = 15 * 1000;

function settingsPath(app) {
  return path.join(app.getPath('userData'), 'printsilo-analytics.json');
}

function readSettings(app) {
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsPath(app), 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_) {
    return {};
  }
}

function writeSettings(app, settings) {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true }); // not there yet on the first launch
    fs.writeFileSync(settingsPath(app), JSON.stringify(settings, null, 2));
  } catch (e) {
    console.warn('[printsilo-analytics] could not save settings:', e.message);
  }
}

function isEnabled(settings) {
  return settings.enabled !== false && !process.env.PRINTSILO_NO_ANALYTICS;
}

/**
 * The Windows installer leaves a file when the box there is cleared (installer.nsh). Each
 * such install turns counts off once, so they can still be turned on later in Settings.
 */
function applyInstallerChoice(settings, installerFile) {
  let stamp;
  try {
    stamp = fs.statSync(installerFile).mtimeMs;
  } catch (_) {
    return false;
  }
  if (settings.installerOptOut === stamp) return false;
  settings.installerOptOut = stamp;
  settings.enabled = false;
  return true;
}

/** The Umami payload for one hit; pure so it can be tested. */
function buildPayload({ version, installId, language, screen, name, platform = process.platform }) {
  const payload = {
    website: WEBSITE_ID,
    hostname: HOSTNAMES[platform] || 'printsilo.other',
    url: `/app/${version}`,
    title: 'PrintSilo',
    language: language || 'en-US',
    screen: screen || '',
    id: installId
  };
  if (name) payload.name = name;
  // Release checks tag their hits so they can be left out of real numbers.
  if (process.env.PRINTSILO_ANALYTICS_TAG) payload.tag = String(process.env.PRINTSILO_ANALYTICS_TAG).slice(0, 50);
  return { type: 'event', payload };
}

function installMain(electron) {
  const { app, ipcMain, net, screen } = electron || {};
  if (!app || !ipcMain) return;

  if (app.isPackaged) {
    const settings = readSettings(app);
    if (applyInstallerChoice(settings, path.join(process.resourcesPath, 'no-usage-counts'))) writeSettings(app, settings);
  }

  ipcMain.handle('printsilo-analytics-get', () => ({
    enabled: isEnabled(readSettings(app)),
    forcedOff: Boolean(process.env.PRINTSILO_NO_ANALYTICS)
  }));
  ipcMain.handle('printsilo-analytics-set', (_event, enabled) => {
    const settings = readSettings(app);
    settings.enabled = Boolean(enabled);
    writeSettings(app, settings);
    return { enabled: isEnabled(settings) };
  });

  if (!app.isPackaged) return; // dev runs and tests never send

  async function send(name) {
    const settings = readSettings(app);
    if (!isEnabled(settings)) return;
    if (!settings.installId) {
      settings.installId = crypto.randomUUID();
      writeSettings(app, settings);
    }
    let size = '';
    try {
      const s = screen.getPrimaryDisplay().size;
      size = `${s.width}x${s.height}`;
    } catch (_) { /* no display info */ }
    const body = buildPayload({
      version: app.getVersion(),
      installId: settings.installId,
      language: app.getLocale(),
      screen: size,
      name
    });
    try {
      const doFetch = net && typeof net.fetch === 'function' ? net.fetch.bind(net) : fetch;
      const res = await doFetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': app.userAgentFallback },
        body: JSON.stringify(body)
      });
      if (!res.ok) console.warn('[printsilo-analytics] collector answered', res.status);
    } catch (_) {
      // Offline or collector down: usage counts must never get in the way.
    }
  }

  app.whenReady().then(() => {
    setTimeout(async () => {
      const settings = readSettings(app);
      if (isEnabled(settings) && !settings.installReported) {
        await send('install');
        const latest = readSettings(app);
        latest.installReported = true;
        writeSettings(app, latest);
      }
      await send();
      const timer = setInterval(() => send(), DAY_MS);
      if (timer.unref) timer.unref();
    }, START_DELAY_MS);
  });
}

module.exports = { installMain, buildPayload, isEnabled, applyInstallerChoice, WEBSITE_ID };
