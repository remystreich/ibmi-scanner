'use strict';

/**
 * Construit l'extension : regroupe src/ et @ibmi-explorer/core dans dist/extension.js (esbuild)
 * et copie l'interface commune (../ui/index.html) dans media/, avec le dictionnaire de traductions
 * (core/i18n.js) intégré à la page : la CSP du panneau n'autorise que les scripts à nonce.
 */

const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const here = __dirname;
fs.mkdirSync(path.join(here, 'media'), { recursive: true });
const page = fs.readFileSync(path.join(here, '..', 'ui', 'index.html'), 'utf8');
const dictionary = fs.readFileSync(path.join(here, '..', 'core', 'i18n.js'), 'utf8');
const tag = '<script src="i18n.js"></script>';
if (!page.includes(tag)) throw new Error(`ui/index.html : balise ${tag} introuvable`);
if (/<\/?script/i.test(dictionary)) throw new Error('core/i18n.js ne doit pas contenir de balise script');
fs.writeFileSync(path.join(here, 'media', 'index.html'), page.replace(tag, () => `<script>\n${dictionary}</script>`));
// Licence du dépôt, incluse dans le .vsix (vsce la cherche dans le dossier de l'extension)
fs.copyFileSync(path.join(here, '..', 'LICENSE'), path.join(here, 'LICENSE'));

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
