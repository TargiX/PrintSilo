/**
 * PrintSilo: checks the files a release needs for in-app updates (printsilo-update.js).
 *
 *   node scripts/update-files.js <folder>         every latest*.yml matches the files next to it
 *   node scripts/update-files.js <folder> --fix   write new checksums, after signing an installer
 *
 * A wrong checksum there leaves everybody on the old version, so run it on the exact files
 * that go to the release.
 */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const NEEDS = { 'latest-mac.yml': ['.zip'], 'latest.yml': ['.exe'], 'latest-linux.yml': ['.AppImage', '.deb'] };
const sha512 = (file) => crypto.createHash('sha512').update(fs.readFileSync(file)).digest('base64');

/** Problems found, one line each. With `fix`, checksums and sizes are written anew. */
function checkFolder(folder, { fix = false } = {}) {
  const problems = [];
  const lists = Object.keys(NEEDS).filter((name) => fs.existsSync(path.join(folder, name)));
  if (!lists.length) return [`No ${Object.keys(NEEDS).join(', ')} in ${folder}`];
  for (const name of lists) {
    const info = yaml.load(fs.readFileSync(path.join(folder, name), 'utf8'));
    const files = info.files || [];
    for (const ending of NEEDS[name]) {
      if (!files.some((file) => file.url.endsWith(ending))) problems.push(`${name}: no ${ending} file`);
    }
    for (const file of files) {
      const full = path.join(folder, file.url);
      if (!fs.existsSync(full)) { problems.push(`${name}: ${file.url} is not in the folder`); continue; }
      if (!file.url.includes(info.version)) problems.push(`${name}: ${file.url} is not version ${info.version}`);
      const real = { sha512: sha512(full), size: fs.statSync(full).size };
      if (fix) Object.assign(file, real);
      // The Windows list has no size.
      else if (real.sha512 !== file.sha512 || (file.size != null && real.size !== file.size)) problems.push(`${name}: ${file.url} has another checksum`);
      if (file.url === info.path) {
        if (fix) info.sha512 = file.sha512;
        else if (info.sha512 !== file.sha512) problems.push(`${name}: the two checksums of ${file.url} differ`);
      }
    }
    if (fix) fs.writeFileSync(path.join(folder, name), yaml.dump(info, { lineWidth: -1 }));
  }
  return problems;
}

module.exports = { checkFolder };

if (require.main === module) {
  const folder = process.argv[2];
  if (!folder) { console.error('Usage: node scripts/update-files.js <folder> [--fix]'); process.exit(2); }
  const problems = checkFolder(folder, { fix: process.argv.includes('--fix') });
  problems.forEach((line) => console.error(line));
  if (problems.length) process.exit(1);
  console.log('Update files are in order');
}
