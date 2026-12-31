import { readFileSync, writeFileSync } from 'node:fs';

const page = new URL('../index.html', import.meta.url);
const engine = readFileSync(new URL('./darkEnergyScanner.js', import.meta.url), 'utf8');
const html = readFileSync(page, 'utf8');
const block = /  \/\/ BEGIN generated dark engine\n[\s\S]*?  \/\/ END generated dark engine/;
if (!block.test(html)) throw Error('Missing engine markers');
const inline = engine.replace('export function createDarkEngine', 'function createDarkEngine').replace(/^(?=.)/gm, '  ');
const result = html.replace(block, () => '  // BEGIN generated dark engine\n' + inline + '  // END generated dark engine');
if (process.argv.includes('--check')) {
  if (result !== html) throw Error('Standalone engine is stale. Run node server/sync-dark.mjs');
} else writeFileSync(page, result);
