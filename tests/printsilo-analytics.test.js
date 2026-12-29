'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildPayload, isEnabled, applyInstallerChoice, WEBSITE_ID } = require('../printsilo-analytics');

test('payload carries only version, random ID, language and screen', () => {
  const body = buildPayload({ version: '3.0.14', installId: 'abc', language: 'ru', screen: '1512x982', platform: 'darwin' });
  assert.deepStrictEqual(body, {
    type: 'event',
    payload: { website: WEBSITE_ID, hostname: 'printsilo.mac', url: '/app/3.0.14', title: 'PrintSilo', language: 'ru', screen: '1512x982', id: 'abc' }
  });
});

test('each system gets its own label', () => {
  assert.strictEqual(buildPayload({ version: '1', installId: 'x', platform: 'win32' }).payload.hostname, 'printsilo.win');
});

test('named event keeps the same shape plus its name', () => {
  assert.strictEqual(buildPayload({ version: '1', installId: 'x', name: 'install' }).payload.name, 'install');
});

test('on unless switched off or forced off by env', () => {
  const saved = process.env.PRINTSILO_NO_ANALYTICS;
  delete process.env.PRINTSILO_NO_ANALYTICS;
  assert.strictEqual(isEnabled({}), true);
  assert.strictEqual(isEnabled({ enabled: false }), false);
  process.env.PRINTSILO_NO_ANALYTICS = '1';
  assert.strictEqual(isEnabled({}), false);
  if (saved === undefined) delete process.env.PRINTSILO_NO_ANALYTICS; else process.env.PRINTSILO_NO_ANALYTICS = saved;
});

test('clearing the box in the Windows installer turns counts off once', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'printsilo-')), 'no-usage-counts');
  const settings = { enabled: true };
  assert.strictEqual(applyInstallerChoice(settings, file), false);
  assert.strictEqual(settings.enabled, true);

  fs.writeFileSync(file, 'x');
  assert.strictEqual(applyInstallerChoice(settings, file), true);
  assert.strictEqual(settings.enabled, false);

  settings.enabled = true; // turned back on in Settings
  assert.strictEqual(applyInstallerChoice(settings, file), false);
  assert.strictEqual(settings.enabled, true);

  fs.utimesSync(file, 1, 1); // installed again with the box cleared
  assert.strictEqual(applyInstallerChoice(settings, file), true);
  assert.strictEqual(settings.enabled, false);
});
