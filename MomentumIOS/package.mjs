// Keep a downloadable Scriptable import alongside its editable JavaScript source.
import { readFileSync, writeFileSync } from 'node:fs';

const source = new URL('./Momentum.js', import.meta.url);
const output = new URL('./Momentum.scriptable', import.meta.url);
const js = readFileSync(source, 'utf8').replaceAll('\r\n', '\n');
const header = js.match(/^\/\/ Variables used by Scriptable\.\n\/\/ [^\n]+\n\/\/ icon-color: ([\w-]+); icon-glyph: ([\w-]+);\n+/);
if (!header) throw new Error('Missing Scriptable icon metadata in Momentum.js');

const launcher = js.match(/^await momentumLaunch\('(v[0-9]+\.[0-9]+\.[0-9]+)', main\);$/m);
if (!launcher || (process.argv.includes('--release') && launcher[1] !== process.env.RELEASE_TAG)) {
  throw new Error('The embedded Momentum launcher version must match the release tag.');
}

const [, color, glyph] = header;
const bundle = JSON.stringify({
  always_run_in_app: false,
  icon: { color, glyph },
  name: 'Momentum',
  script: js.slice(header[0].length),
  share_sheet_inputs: []
}, null, 2) + '\n';

if (process.argv.includes('--check')) {
  if (readFileSync(output, 'utf8').replaceAll('\r\n', '\n') !== bundle) {
    throw new Error('Momentum.scriptable is out of date. Run node MomentumIOS/package.mjs');
  }
} else {
  writeFileSync(output, bundle);
}
