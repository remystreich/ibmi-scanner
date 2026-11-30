'use strict';

/**
 * Cache disque des scans (JSON, sans identifiants). Le dossier est fourni par l'hôte :
 * ./cache pour l'application web, le stockage global de l'extension pour VS Code.
 */

const fs = require('fs');
const path = require('path');

// v3 : les caches du mode simulé sont séparés de ceux du mode réel (anciens caches ignorés)
const CACHE_VERSION = 3;

function cacheKey(host, libraries, mock) {
  return `${mock ? 'MOCK_' : ''}${host}_${libraries.join('_')}`.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 200);
}

function createFileCache(dir) {
  const file = (host, libraries, mock) => path.join(dir, cacheKey(host, libraries, mock) + '.json');
  return {
    read(host, libraries, mock) {
      const f = file(host, libraries, mock);
      if (!fs.existsSync(f)) return null;
      try {
        const data = JSON.parse(fs.readFileSync(f, 'utf8'));
        if (data.cacheVersion !== CACHE_VERSION) return null;
        if (!!data.mock !== !!mock) return null; // jamais de données fictives en mode réel (et inversement)
        return data;
      } catch (_) {
        return null;
      }
    },
    write(host, libraries, mock, data) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file(host, libraries, mock), JSON.stringify(data), 'utf8');
    }
  };
}

module.exports = { CACHE_VERSION, cacheKey, createFileCache };
