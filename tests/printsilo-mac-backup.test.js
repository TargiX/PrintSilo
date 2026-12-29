'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { syncLaunchAgent, launchAgentPlist, LAUNCH_AGENT_LABEL, SHARED_LAUNCH_AGENT_LABEL } = require('../scheduled-backup');

const SILO = '/Applications/PrintSilo.app/Contents/MacOS/PrintSilo';
const VENTORY = '/Applications/Printventory.app/Contents/MacOS/Printventory';

function mac(sharedExe) {
  const agentsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'printsilo-agents-'));
  const shared = path.join(agentsDir, `${SHARED_LAUNCH_AGENT_LABEL}.plist`);
  if (sharedExe) fs.writeFileSync(shared, launchAgentPlist({ exePath: sharedExe, frequency: 'daily' }).replace(LAUNCH_AGENT_LABEL, SHARED_LAUNCH_AGENT_LABEL));
  const calls = [];
  return {
    shared,
    own: path.join(agentsDir, `${LAUNCH_AGENT_LABEL}.plist`),
    calls,
    sync: (enable) => syncLaunchAgent({
      enable, frequency: 'daily', time: '04:00', exePath: SILO, agentsDir, uid: 501,
      exec: async (_file, args) => { calls.push(args.join(' ')); if (args[0] === 'bootout') throw new Error('not loaded'); }
    })
  };
}

for (const enable of [false, true]) {
  test(`Printventory's schedule stays with PrintSilo backups ${enable ? 'on' : 'off'}`, async () => {
    const m = mac(VENTORY);
    const before = fs.readFileSync(m.shared, 'utf8');
    await m.sync(enable);
    assert.strictEqual(fs.readFileSync(m.shared, 'utf8'), before);
    assert.ok(!m.calls.some((c) => c.includes(SHARED_LAUNCH_AGENT_LABEL)), m.calls.join());
    assert.strictEqual(fs.existsSync(m.own), enable);
  });

  test(`a schedule left by an older PrintSilo is replaced, backups ${enable ? 'on' : 'off'}`, async () => {
    const m = mac(SILO);
    await m.sync(enable);
    assert.ok(!fs.existsSync(m.shared));
    assert.ok(m.calls.includes(`bootout gui/501/${SHARED_LAUNCH_AGENT_LABEL}`));
    assert.strictEqual(fs.existsSync(m.own), enable);
    assert.strictEqual(m.calls.some((c) => c.startsWith('bootstrap')), enable);
  });
}
