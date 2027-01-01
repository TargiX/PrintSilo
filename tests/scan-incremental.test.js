'use strict';
const test = require('node:test');
const fs = require('node:fs/promises');
const { Worker } = require('node:worker_threads');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

test('reuse listings but recheck file metadata and see additions, moves and deletions', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'library-walk-'));
  t.after(() => fs.rm(root,{recursive:true,force:true}));
  const file = path.join(root, 'a.stl');
  await fs.writeFile(file,'aaa');
  const date = new Date(Date.now()-30001);
  await fs.utimes(root,date,date);
  let previous;
  async function scan() {
    const w = new Worker(require.resolve('../scan-worker'));
    const files = [];
    try {
      const r = await new Promise((done,fail) => {
        w.on('error',fail);
        w.on('message',m => {
          if (m.type === 'batch') files.push(...m.files);
          if (m.type === 'done') done(m.result);
          if (m.type === 'error') fail(new Error(m.error));
        });
        w.postMessage({ directoryPath:root, maxFileSize:1024, snapshot:{previous}, scanExtensions:['.stl'] });
      });
      assert(!r.incomplete);
      previous = r.listing;
      return files.map(f => [f.fileName,f.size]).sort();
    } finally { await w.terminate(); }
  }
  assert.deepEqual(await scan(),[['a.stl',3]]);
  await fs.writeFile(file,'aaaaa');
  assert.deepEqual(await scan(),[['a.stl',5]]);
  const moved = path.join(root,'new.stl');
  await fs.rename(file,moved);
  await fs.writeFile(file,'a');
  assert.deepEqual(await scan(),[['a.stl',1],['new.stl',5]]);
  await fs.unlink(moved);
  assert.deepEqual(await scan(),[['a.stl',1]]);
});

test('streamed native batches are provisional and fallback discards them', { skip: process.platform !== 'darwin' }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'scan-native-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const native = path.resolve(__dirname,'../native/mesh3mf/dist/printsilo-scan');
  try {await fs.access(native);} catch {return t.skip('Build native scanner first');}
  for(let i=0;i<1020;i++) await fs.writeFile(path.join(root,i+'.stl'),'abcd');
  const fake=path.join(root,'test.sh');
  await fs.writeFile(fake,'#!/bin/sh\n"'+native+'" "$@"\nexit 1\n',{mode:0o700});
  for (const nativeScanner of [native,fake]) {
    const w=new Worker(require.resolve('../scan-worker'));
    const staged=[], committed=[];
    try {
      const result=await new Promise((resolve,reject)=>{
        w.on('error',reject);
        w.on('message',m=>{
          if(m.type==='stage') staged.push(...m.files);
          if(m.type==='batch') committed.push(...m.files);
          if(m.type==='discard') {assert.equal(staged.length,1000);staged.length=0;}
          if(m.type==='error') reject(Error(m.error));
          if(m.type==='done') resolve(m.result);
        });
        w.postMessage({directoryPath:root,streaming:true,nativeScanner,scanExtensions:['.stl'],maxFileSize:1024});
      });
      assert.equal(staged.length,nativeScanner===native?1020:0);
      assert.equal(committed.length,nativeScanner===native?0:1020);
      assert.equal(new Set(staged.concat(committed).map(f=>f.filePath)).size,1020);
      assert.equal(result.incomplete,false);
    } finally {await w.terminate();}
  }
});
