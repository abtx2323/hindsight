#!/usr/bin/env node
// build.js: copies the example programs into a module the playground can import.
//
// The page is not allowed to fetch anything (see the Content-Security-Policy in
// index.html), so the programs have to arrive as code.
//
//   node tools/build.js           write playground/sources.js
//   node tools/build.js --check   fail if it is out of date

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const files = readdirSync(new URL('examples/', root)).filter((f) => f.endsWith('.hind')).sort();
const quote = (text) => `\`${text.replaceAll('\\', '\\\\').replaceAll('`', '\\`').replaceAll('${', '\\${')}\``;
const body = files.map((f) => `  ${JSON.stringify(f.replace('.hind', ''))}: ${quote(readFileSync(new URL(`examples/${f}`, root), 'utf8'))},`).join('\n');
const text = `// Made by tools/build.js from the files in examples/. Edit those instead.\n\nexport const SOURCES = {\n${body}\n};\n`;
const target = new URL('playground/sources.js', root);

if (process.argv.includes('--check')) {
  if (readFileSync(target, 'utf8') !== text) {
    console.error('playground/sources.js is out of date. Run: npm run build');
    process.exit(1);
  }
  console.log('playground/sources.js is up to date.');
} else {
  writeFileSync(target, text);
  console.log(`Wrote ${files.length} programs to playground/sources.js.`);
}
