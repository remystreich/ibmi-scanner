'use strict';

/**
 * Scan complet : DSPPGMREF (QTEMP/REFPGM) + OBJECT_STATISTICS + BOUND_SRVPGM_INFO + DSPDBR.
 * Toutes les étapes s'exécutent sur une même connexion (même job, même QTEMP).
 */

const { firstLine, errorText } = require('./connection');
const { CACHE_VERSION } = require('./cache');
const { message, has } = require('./i18n');

const PROGRAM_TYPES = { P: '*PGM', V: '*SRVPGM', Q: '*QRYDFN', S: '*SQLPKG', M: '*MODULE' };

const REFPGM_COLUMNS = `
  TRIM(WHLIB)  AS WHLIB,
  TRIM(WHPNAM) AS WHPNAM,
  TRIM(WHTEXT) AS WHTEXT,
  WHFNUM,
  TRIM(WHFNAM) AS WHFNAM,
  TRIM(WHLNAM) AS WHLNAM,
  TRIM(WHSNAM) AS WHSNAM,
  WHRFNO,
  TRIM(CHAR(WHFUSG)) AS WHFUSG,
  TRIM(WHRFNM) AS WHRFNM,
  TRIM(WHRFSN) AS WHRFSN,
  WHRFFN,
  TRIM(WHOBJT) AS WHOBJT,
  TRIM(WHOTYP) AS WHOTYP`;

const OBJSTAT_SQL = `
  SELECT
    TRIM(OBJNAME) AS OBJNAME,
    TRIM(OBJTYPE) AS OBJTYPE,
    TRIM(OBJATTRIBUTE) AS OBJATTRIBUTE,
    TRIM(SQL_OBJECT_TYPE) AS SQL_OBJECT_TYPE,
    TRIM(OBJTEXT) AS OBJTEXT,
    OBJSIZE,
    TRIM(OBJOWNER) AS OBJOWNER,
    VARCHAR_FORMAT(OBJCREATED, 'YYYY-MM-DD HH24:MI:SS') AS OBJCREATED,
    VARCHAR_FORMAT(CHANGE_TIMESTAMP, 'YYYY-MM-DD HH24:MI:SS') AS CHANGE_TIMESTAMP,
    VARCHAR_FORMAT(LAST_USED_TIMESTAMP, 'YYYY-MM-DD HH24:MI:SS') AS LAST_USED_TIMESTAMP,
    DAYS_USED_COUNT,
    TRIM(SOURCE_FILE) AS SOURCE_FILE,
    TRIM(SOURCE_LIBRARY) AS SOURCE_LIBRARY,
    TRIM(SOURCE_MEMBER) AS SOURCE_MEMBER
  FROM TABLE(QSYS2.OBJECT_STATISTICS(?, '*PGM *SRVPGM *FILE *DTAARA *DTAQ *CMD *QRYDFN'))`;

const BINDINGS_SQL = `
  SELECT
    TRIM(PROGRAM_LIBRARY) AS PGMLIB,
    TRIM(PROGRAM_NAME) AS PGMNAME,
    TRIM(OBJECT_TYPE) AS PGMTYPE,
    TRIM(BOUND_SERVICE_PROGRAM_LIBRARY) AS SRVLIB,
    TRIM(BOUND_SERVICE_PROGRAM) AS SRVNAME
  FROM QSYS2.BOUND_SRVPGM_INFO
  WHERE PROGRAM_LIBRARY = ? AND BOUND_SERVICE_PROGRAM_LIBRARY <> 'QSYS'`;

function str(v) {
  return v == null ? '' : String(v).trim();
}

function num(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Avertissement d'une étape en échec ; les messages IBM i courants ont une raison traduite (clé cpf.<id>). */
function describeFailure(lib, step, res) {
  if (res.id && has('cpf.' + res.id)) {
    return message('warn.stepKnown', { lib, step, reason: { key: 'cpf.' + res.id }, id: res.id });
  }
  return message('warn.step', { lib, step, detail: (res.id ? res.id + ' ' : '') + firstLine(res.error) });
}

/** Étapes A, B, C : DSPPGMREF de chaque bibliothèque vers QTEMP/REFPGM puis lecture. */
async function readProgramReferences(conn, libraries, warnings) {
  await conn.tryCmd('DLTF FILE(QTEMP/REFPGM)');

  let anyOk = false;
  for (const lib of libraries) {
    const res = await conn.tryCmd(
      `DSPPGMREF PGM(${lib}/*ALL) OUTPUT(*OUTFILE) OBJTYPE(*PGM *SRVPGM *QRYDFN) ` +
      'OUTFILE(QTEMP/REFPGM) OUTMBR(*FIRST *ADD)'
    );
    if (res.ok) anyOk = true;
    else warnings.push(describeFailure(lib, 'DSPPGMREF', res));
  }
  if (!anyOk) return [];

  let rows;
  try {
    rows = await conn.query(`SELECT ${REFPGM_COLUMNS}, TRIM(WHSPKG) AS WHSPKG FROM QTEMP.REFPGM`);
  } catch (_) {
    // WHSPKG absent sur certaines versions : relecture sans la colonne
    rows = await conn.query(`SELECT ${REFPGM_COLUMNS} FROM QTEMP.REFPGM`);
  }

  // Valeurs normalisées en chaînes (format identique aux exports SQL/ACS)
  return rows.map(r => {
    const o = {};
    for (const [k, v] of Object.entries(r)) o[k] = str(v);
    return o;
  });
}

/** Ne garde chaque programme que depuis la première bibliothèque de la liste où il existe. */
function dedupePrograms(rows, libraries) {
  const rank = new Map(libraries.map((l, i) => [l, i]));
  const best = new Map();
  for (const r of rows) {
    const key = r.WHPNAM + '|' + (PROGRAM_TYPES[r.WHSPKG] || '*PGM');
    const cur = best.get(key);
    const rk = rank.has(r.WHLIB) ? rank.get(r.WHLIB) : 999;
    if (cur === undefined || rk < cur.rank) best.set(key, { rank: rk, lib: r.WHLIB });
  }
  return rows.filter(r => best.get(r.WHPNAM + '|' + (PROGRAM_TYPES[r.WHSPKG] || '*PGM')).lib === r.WHLIB);
}

/** Étape 4 : métadonnées DSPOBJD, première bibliothèque prioritaire. */
async function readObjectsMeta(conn, libraries, warnings) {
  const meta = {};
  for (const lib of libraries) {
    let rows;
    try {
      rows = await conn.query(OBJSTAT_SQL, [lib]);
    } catch (err) {
      warnings.push(message('warn.step', { lib, step: 'OBJECT_STATISTICS', detail: firstLine(errorText(err)) }));
      continue;
    }
    for (const r of rows) {
      const name = str(r.OBJNAME);
      const type = str(r.OBJTYPE);
      if (!name) continue;
      if (!meta[name]) meta[name] = {};
      const existing = meta[name][type];
      if (existing) {
        if (!existing.alsoIn.includes(lib)) existing.alsoIn.push(lib);
        continue;
      }
      meta[name][type] = {
        library: lib,
        objName: name,
        objType: type,
        objAttribute: str(r.OBJATTRIBUTE),
        sqlObjectType: str(r.SQL_OBJECT_TYPE),
        objText: str(r.OBJTEXT),
        objSize: num(r.OBJSIZE),
        objOwner: str(r.OBJOWNER),
        objCreated: str(r.OBJCREATED),
        changeTimestamp: str(r.CHANGE_TIMESTAMP),
        lastUsedTimestamp: str(r.LAST_USED_TIMESTAMP),
        daysUsedCount: num(r.DAYS_USED_COUNT),
        sourceFile: str(r.SOURCE_FILE),
        sourceLibrary: str(r.SOURCE_LIBRARY),
        sourceMember: str(r.SOURCE_MEMBER),
        alsoIn: []
      };
    }
  }
  return meta;
}

/** Étape 5 : liaisons programme → programme de service (hors QSYS). */
async function readBindings(conn, libraries, warnings) {
  const out = [];
  for (const lib of libraries) {
    try {
      const rows = await conn.query(BINDINGS_SQL, [lib]);
      for (const r of rows) {
        out.push({
          library: str(r.PGMLIB),
          program: str(r.PGMNAME),
          programType: str(r.PGMTYPE),
          srvLibrary: str(r.SRVLIB),
          srvpgm: str(r.SRVNAME)
        });
      }
    } catch (err) {
      warnings.push(message('warn.bindings', { detail: firstLine(errorText(err)) }));
      break; // même cause pour toutes les bibliothèques
    }
  }
  return out;
}

/** Étape 6 : relations PF → LF/vues (DSPDBR). Les bibliothèques sans fichier BD sont ignorées en silence. */
async function readDbRelations(conn, libraries) {
  await conn.tryCmd('DLTF FILE(QTEMP/DBR)');
  let anyOk = false;
  for (const lib of libraries) {
    const res = await conn.tryCmd(
      `DSPDBR FILE(${lib}/*ALL) OUTPUT(*OUTFILE) OUTFILE(QTEMP/DBR) OUTMBR(*FIRST *ADD)`
    );
    if (res.ok) anyOk = true;
  }
  if (!anyOk) return [];
  let rows;
  try {
    rows = await conn.query('SELECT * FROM QTEMP.DBR');
  } catch (_) {
    return [];
  }
  const out = [];
  const seen = new Set();
  for (const r of rows) {
    const rel = {
      file: str(r.WHRFI),
      library: str(r.WHRLI),
      dependent: str(r.WHREFI),
      dependentLibrary: str(r.WHRELI),
      type: str(r.WHTYPE)
    };
    if (!rel.file || !rel.dependent) continue;
    const k = `${rel.library}/${rel.file}>${rel.dependentLibrary}/${rel.dependent}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(rel);
  }
  return out;
}

/**
 * Scan complet.
 * @param {object} opts
 * @param {Function} opts.run       run(fn) exécute fn(conn) en exclusivité sur la connexion
 * @param {string}   opts.host      nom de l'hôte (clé de cache, affichage)
 * @param {string[]} opts.libraries bibliothèques validées, dans l'ordre de priorité
 * @param {boolean}  [opts.forceRefresh]
 * @param {boolean}  [opts.mock]    données simulées (jamais mélangées au cache réel)
 * @param {object}   [opts.cache]   cache créé par createFileCache (facultatif)
 */
async function scan({ run, host, libraries, forceRefresh = false, mock = false, cache = null }) {
  if (!forceRefresh && cache) {
    const cached = cache.read(host, libraries, mock);
    if (cached) return { ...cached, cached: true };
  }

  const result = await run(async (conn) => {
    const warnings = [];
    const rawRows = await readProgramReferences(conn, libraries, warnings);
    const pgmref = dedupePrograms(rawRows, libraries);
    const objectsMeta = await readObjectsMeta(conn, libraries, warnings);
    const bindings = await readBindings(conn, libraries, warnings);
    const dbr = await readDbRelations(conn, libraries);
    return { warnings, pgmref, rawCount: rawRows.length, objectsMeta, bindings, dbr };
  });

  const data = {
    cacheVersion: CACHE_VERSION,
    mock: !!mock,
    scannedAt: new Date().toISOString(),
    host,
    libraries,
    warnings: result.warnings,
    stats: {
      pgmrefRows: result.pgmref.length,
      pgmrefRowsBeforeDedup: result.rawCount,
      objects: Object.keys(result.objectsMeta).length,
      bindings: result.bindings.length,
      dbr: result.dbr.length
    },
    pgmref: result.pgmref,
    bindings: result.bindings,
    dbr: result.dbr,
    objectsMeta: result.objectsMeta
  };
  if (cache) cache.write(host, libraries, mock, data);
  return { ...data, cached: false };
}

module.exports = { scan, dedupePrograms };
