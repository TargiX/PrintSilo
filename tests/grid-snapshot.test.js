'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {ensureGridStamp,gridStamp} = require('../catalog-performance');
const {createPreviewCache} = require('../preview-cache');

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'grid-snapshot-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
test('grid stamp survives reopen and tracks other writers and rollback', t => {
  const Database = require('better-sqlite3');
  const file = path.join(temp(t),'db');
  const db = new Database(file);
  db.exec('CREATE TABLE models (id INTEGER PRIMARY KEY, name TEXT)');
  ensureGridStamp(db);
  let stamp = gridStamp(db);
  assert.ok(stamp);
  db.close();
  const reader = new Database(file);
  const writer = new Database(file);
  ensureGridStamp(reader);
  assert.equal(gridStamp(reader),stamp);
  writer.exec("BEGIN; INSERT INTO models VALUES(2,'test'); ROLLBACK");
  assert.equal(gridStamp(reader),stamp);
  for (const sql of ["INSERT INTO models VALUES(1,'α')","UPDATE models SET name='β'","DELETE FROM models"]) {
    writer.exec(sql);
    assert.notEqual(gridStamp(reader),stamp);
    stamp = gridStamp(reader);
  }
  writer.exec('DROP TRIGGER printsilo_grid_v1_UPDATE');
  assert.equal(gridStamp(reader),null);
  ensureGridStamp(reader);
  assert.notEqual(gridStamp(reader),stamp);
  writer.close();
  reader.close();
});

test('unicode grid pages share the quota, CRC and clear generation with previews', async t => {
  const dir = temp(t);
  const cache = createPreviewCache(1000,100);
  const file = path.join(dir,'a'.repeat(64)+'.grid');
  const value = 'модель 上海 🐉';
  await cache.configure(dir);
  assert.equal(await cache.storeCard(file,value),true);
  assert.equal(await cache.card(file),value);
  assert.equal(await cache.storeCard(file,'🐉'.repeat(30)),false);
  const next = createPreviewCache(1000,100);
  assert.equal((await next.configure(dir)).used,4+Buffer.byteLength(value));
  fs.writeFileSync(file,'broken');
  assert.equal(await next.card(file),null);
  const epoch = next.epoch();
  await next.configure(dir,100,true);
  assert.equal(await next.storeCard(file,value,epoch),false);
  assert.equal(fs.existsSync(file),false);
});

test('native grouping uses byte offsets and first occurrence', t => {
  const native = require('../threemf-native').load();
  if (!native) return t.skip('Native extension unavailable');
  const keys = ['ёж','印','ёж','a','印'];
  const out = new Uint32Array(keys.length);
  let n = 0;
  const ends = Uint32Array.from(keys.map(k => n += Buffer.byteLength(k)));
  const data = Buffer.from(keys.join(''));
  assert.equal(native.catalogGroups(data,ends,out),0);
  assert.deepEqual([...out],[0,1,0,3,1]);
  ends[2] = data.length + 10;
  assert.equal(native.catalogGroups(data,ends,out),-1);
});

test('binary startup covers preserve row positions across gaps and exact original bytes', () => {
  const {packCovers} = require('../catalog-performance');
  const bytes = Buffer.from([0,17,128,255,33]);
  const prefix = 'data:image/webp;base64,';
  const rows = Array.from({length:51},(_,id) => ({id,filePath:'模型/'+id,
    image:id % 2 ? null : prefix+bytes.toString('base64')}));
  rows[0].image = '3d.png';
  rows[2].image = 'data:text/html;base64,AAAA';
  const packed = packCovers(JSON.stringify(rows));
  assert.equal(packed.length,23);
  assert.equal(packed[0].index,4);
  for (const item of packed) {
    assert.equal(rows[item.index].filePath,item.filePath);
    assert.equal(rows[item.index].id,item.id);
    assert.deepEqual(item.bytes,bytes);
    assert.equal(item.prefix,prefix);
  }
});

test('only 250px square PNG candidates incur canvas failure-art checks', () => {
  const source = fs.readFileSync(path.join(__dirname,'../renderer.js'),'utf8');
  const fn = source.match(/function isFailurePlaceholderThumbnail\(thumb\) \{[\s\S]*?\n\}/)[0];
  const png = (w,h) => {
    const header = Buffer.alloc(24);
    Buffer.from('89504e470d0a1a0a0000000d49484452','hex').copy(header);
    header.writeUInt32BE(w,16);
    header.writeUInt32BE(h,20);
    return 'data:image/png;base64,' + header.toString('base64');
  };
  let builds = 0;
  const check = require('node:vm').runInNewContext('('+fn+')',{
    getFailurePlaceholderThumbnails() { builds++; return new Set([png(250,250)+'failure']); }
  });
  for (const src of [png(512,512),png(250,249),'data:image/webp;base64,1234']) assert.equal(check(src),false);
  assert.equal(builds,0);
  assert.equal(check('3d.png'),true);
  assert.equal(check(png(250,250)+'image'),false);
  assert.equal(check(png(250,250)+'failure'),true);
});

test('a startup gallery contributes only a complete, bounded primary image', () => {
  const db = new (require('better-sqlite3'))(':memory:');
  db.exec('CREATE TABLE models (id INTEGER PRIMARY KEY,filePath TEXT,thumbnail TEXT,deleted_at INTEGER)');
  const first = 'data:image/webp;base64,QUJD';
  const huge = 'data:image/png;base64,'+'A'.repeat(300000);
  const cards = [1,2,3,4].map(id => ({id,filePath:'model'+id}));
  for (const {id,filePath} of cards) {
    db.prepare('INSERT INTO models VALUES(?,?,?,?)').run(id,filePath,
      id === 2 ? huge+'::'+first : first+'::'+huge,id === 3 ? 1 : null);
  }
  const thumbs = {model4:'existing'};
  require('../catalog-performance').fillCoverGaps(db,cards,thumbs);
  assert.deepEqual(thumbs,{model4:'existing',model1:first});
  db.close();
});
