'use strict';

/**
 * Construit l'extension : regroupe src/ et @ibmi-explorer/core dans dist/extension.js (esbuild)
 * et copie l'interface commune (../ui/index.html) dans media/, sans les ajouts réservés à l'application web.
 */

const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const here = __dirname;
fs.mkdirSync(path.join(here, 'media'), { recursive: true });
// Les blocs « web-addons » dépendent de routes et de scripts servis par web/server.js
const ui = fs.readFileSync(path.join(here, '..', 'ui', 'index.html'), 'utf8');
fs.writeFileSync(path.join(here, 'media', 'index.html'),
  ui.replace(/[ \t]*<!-- web-addons -->[\s\S]*?<!-- \/web-addons -->\r?\n/g, ''));

esbuild.buildSync({
  entryPoints: [path.join(here, 'src', 'extension.js')],
  bundle: true,
  outfile: path.join(here, 'dist', 'extension.js'),
  platform: 'node',
  format: 'cjs',
  target: 'node18',
  external: ['vscode'],
  sourcemap: false,
  minify: false,
  logLevel: 'info'
});
