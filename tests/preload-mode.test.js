'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load(invoke) {
  const api = {};
  const channels = new Set();
  const ipcRenderer = { invoke, on: channel => channels.add(channel) };
  const contextBridge = { exposeInMainWorld: (key, value) => { api[key] = value; } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../preload.js'), 'utf8'), {
    require: name => name === 'electron' ? { ipcRenderer, contextBridge } : require('../package.json'),
    console: { log() {}, warn() {}, error() {} },
    setTimeout
  });
  return { bridge: api.electron, channels };
}

test('startup shares one mode check across previews, thumbnails and the rest of the window', async () => {
  for (const server of [false, true]) {
    let calls = 0;
    const { bridge, channels } = load(async channel => {
      assert.equal(channel, 'is-server-mode');
      calls++;
      return server;
    });
    bridge.receive('preview-model', () => {});
    bridge.receive('preview-bundle-models', () => {});
    const result = await Promise.all([bridge.isServerMode(), bridge.isServerThumbnailWorker(), bridge.isServerMode()]);
    assert.deepEqual(result, [server, server, server]);
    assert.equal(await bridge.isServerMode(), server);
    assert.equal(channels.has('preview-model'), !server);
    assert.equal(channels.has('preview-bundle-models'), !server);
    assert.equal(calls, 1);
  }
});

test('a failed startup request does not permanently cache a guess', async () => {
  let calls = 0;
  const { bridge } = load(async () => {
    if (++calls === 1) throw new Error('not ready');
    return true;
  });
  await assert.rejects(bridge.isServerMode(), /not ready/);
  assert.equal(await bridge.isServerMode(), true);
  assert.equal(await bridge.isServerThumbnailWorker(), true);
  assert.equal(calls, 2);
});
