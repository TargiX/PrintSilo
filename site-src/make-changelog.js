/**
 * Writes site/changelog.html from the GitHub releases and puts the latest stable one on the
 * home page (between the "latest" comments). Run after every release, before the deploy.
 * Usage: node site-src/make-changelog.js   (needs the gh command line tool)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const REPO = 'TargiX/PrintSilo';
const site = path.join(__dirname, '../site');
const releases = JSON.parse(execFileSync('gh', ['api', `repos/${REPO}/releases?per_page=100`], { encoding: 'utf8', maxBuffer: 1 << 26 })).filter((r) => !r.draft);

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inline = (s) => esc(s)
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>');
const date = (iso) => new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });

/** The little Markdown our release notes use: ### headings, "- " lists, tables (left out) and text. */
function html(body) {
  const out = [];
  let list = false;
  const close = () => { if (list) out.push('</ul>'); list = false; };
  for (const raw of body.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    if (!line) { close(); continue; }
    if (line[0] === '|' || /^\*\*Download:\*\*/.test(line)) continue;
    if (/^#{1,4} /.test(line)) { close(); out.push(`<h3>${inline(line.replace(/^#+ /, ''))}</h3>`); }
    else if (/^[-*] /.test(line)) { if (!list) out.push('<ul>'); list = true; out.push(`<li>${inline(line.slice(2))}</li>`); }
    else { close(); out.push(`<p>${inline(line)}</p>`); }
  }
  close();
  return out.join('\n');
}

const version = (r) => r.tag_name.replace(/^v/, '');
const id = (r) => 'v' + version(r).replace(/[^\w.-]/g, '');
const entry = (r) => `
      <article id="${id(r)}">
        <header>
          <h2><a href="#${id(r)}">${esc(version(r))}</a></h2>
          <p>${date(r.published_at)}${r.prerelease ? '<br>Beta for Windows and Linux' : ''}</p>
          <p><a href="${esc(r.html_url)}">Download</a></p>
        </header>
        <div>${html(r.body || '')}</div>
      </article>`;

const page = fs.readFileSync(path.join(__dirname, 'changelog.template.html'), 'utf8');
fs.writeFileSync(path.join(site, 'changelog.html'), page.replace('<!-- releases -->', () => releases.map(entry).join('\n')));

// Home page: the first line under each heading of the latest stable release. A small one is
// filled up from the releases before it with the same first two numbers.
const stable = releases.filter((r) => !r.prerelease);
const last = stable[0];
const series = version(last).split('.').slice(0, 2).join('.');
const headings = (r) => (r.body || '').replace(/\r/g, '').split(/^### /m).slice(1).map((part) => {
  const [head, ...rest] = part.split('\n');
  const first = rest.find((l) => l.startsWith('- '));
  return first ? `\n          <div><dt>${inline(head.trim())}</dt><dd>${inline(first.slice(2).trim())}</dd></div>` : '';
}).filter(Boolean);
const own = headings(last);
const parts = [...own, ...stable.slice(1).filter((r) => version(r).startsWith(series + '.')).flatMap(headings)].slice(0, 3);
const title = own.length < parts.length ? series : version(last);
const home = path.join(site, 'index.html');
const slot = /<!-- latest -->[\s\S]*<!-- \/latest -->/;
const before = fs.readFileSync(home, 'utf8');
if (!slot.test(before)) throw new Error('index.html has no "latest" block');
fs.writeFileSync(home, before.replace(slot, () => `<!-- latest -->
        <h2>New in ${esc(title)}</h2>
        <p class="when">${date(last.published_at)}. <a href="/changelog">All releases</a></p>
        <dl>${parts.join('')}
        </dl>
        <!-- /latest -->`).replace(/("softwareVersion": ")[^"]*/, (m, a) => a + version(last)));
console.log(`${releases.length} releases, latest stable ${version(last)}`);
