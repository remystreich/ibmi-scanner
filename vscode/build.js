'use strict';

/**
 * Construit l'extension : regroupe src/ et @ibmi-explorer/core dans dist/extension.js (esbuild)
 * et copie l'interface commune (../ui/index.html) dans media/.
 */

const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const here = __dirname;
fs.mkdirSync(path.join(here, 'media'), { recursive: true });
fs.copyFileSync(path.join(here, '..', 'ui', 'index.html'), path.join(here, 'media', 'index.html'));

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
