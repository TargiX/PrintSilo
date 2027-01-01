'use strict';

// The macOS package ships a single universal Node-API module. Build in a
// private directory and publish only after both architectures link.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const source = path.resolve(__dirname, '../native/mesh3mf');
const output = path.join(source, 'dist');
const headers = process.env.NODE_HEADERS || path.resolve(process.execPath, '../../include/node');
const run = (cmd, args, env = process.env) => execFileSync(cmd, args, { stdio: 'inherit', env });

function build() {
  if (process.platform !== 'darwin') throw new Error('The native 3MF build currently targets macOS.');
  if (!fs.existsSync(path.join(headers, 'node_api.h'))) {
    throw new Error('Set NODE_HEADERS to the directory containing node_api.h.');
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'printsilo-mesh-'));
  const architectures = [
    { arch: 'arm64', target: 'aarch64-apple-darwin' },
    { arch: 'x86_64', target: 'x86_64-apple-darwin' }
  ];
  try {
    const env = { ...process.env, MACOSX_DEPLOYMENT_TARGET: '12.0' };
    const modules = architectures.map(({ arch, target }) => {
      const lib = path.join(dir, arch + '.a');
      const module = path.join(dir, arch + '.node');
      run('rustc', [
        '--edition=2021', '--crate-type=staticlib', '--target', target,
        '-C', 'opt-level=3', '-C', 'overflow-checks=yes', '-C', 'codegen-units=1',
        path.join(source, 'mesh.rs'), '-o', lib
      ], env);
      run('clang', [
        '-arch', arch, '-O3', '-Wall', '-Wextra', '-Werror', '-bundle',
        '-undefined', 'dynamic_lookup', '-Wl,-dead_strip', '-I', headers,
        path.join(source, 'bridge.c'), lib, '-o', module
      ], env);
      return module;
    });
    fs.mkdirSync(output, { recursive: true });
    const walkers = architectures.map(({ arch, target }) => {
      const file = path.join(dir, arch + '-scan');
      run('rustc', ['--edition=2021', '--target', target, '-O', '-C', 'overflow-checks=yes',
        path.join(source, 'walk.rs'), '-o', file], env);
      return file;
    });
    const scanner = path.join(output, 'printsilo-scan');
    run('lipo', ['-create', ...walkers, '-output', scanner + '.' + process.pid]);
    fs.renameSync(scanner + '.' + process.pid, scanner);
    const destination = path.join(output, 'printsilo_3mf.node');
    const tmp = destination + '.' + process.pid;
    try {
      run('lipo', ['-create', ...modules, '-output', tmp]);
      const slices = execFileSync('lipo', ['-archs', tmp], { encoding: 'utf8' }).trim().split(/\s+/);
      if (!architectures.every(({ arch }) => slices.includes(arch))) {
        throw new Error('Missing native architecture in the universal 3MF module.');
      }
      fs.renameSync(tmp, destination);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    console.log('Built native 3MF module for Apple Silicon and Intel.');
  } finally {
    fs.rmSync(dir, { force: true, recursive: true });
  }
}

if (require.main === module) build();

// electron-builder calls beforePack for both macOS slices in one process.
let built = false;
module.exports = function beforePack(context) {
  if (context.electronPlatformName === 'darwin' && !built) {
    build();
    built = true;
  }
};
