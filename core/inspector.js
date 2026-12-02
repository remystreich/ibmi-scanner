'use strict';

/**
 * Description d'un fichier : champs (DSPFFD, repli SYSCOLUMNS2) et clés (DSPFD *ACCPTH).
 * Les commandes passent par QTEMP sur la connexion de la session.
 */

const { isIbmiName } = require('./validate');
const { firstLine, errorText } = require('./connection');
const { message } = require('./i18n');

const DB_ATTRS = new Set(['PF', 'LF', 'PF-DTA', 'LF-DTA', 'TABLE', 'VIEW', 'INDEX']);

const FFD_TYPES = {
  A: 'CHAR', P: 'PACKED', S: 'ZONED', B: 'BINARY', F: 'FLOAT', H: 'HEX',
  L: 'DATE', T: 'TIME', Z: 'TIMESTAMP', O: 'OPEN', J: 'ONLY', E: 'EITHER', G: 'GRAPHIC', '5': 'BINARY CHAR'
};
const NUMERIC = new Set(['PACKED', 'ZONED', 'BINARY', 'FLOAT', 'DECIMAL', 'NUMERIC', 'INTEGER', 'SMALLINT', 'BIGINT', 'DOUBLE', 'REAL']);

const SYSCOLUMNS_SQL = `
  SELECT
    ORDINAL_POSITION,
    TRIM(SYSTEM_COLUMN_NAME) AS SYSTEM_COLUMN_NAME,
    TRIM(COLUMN_NAME) AS COLUMN_NAME,
    TRIM(DATA_TYPE) AS DATA_TYPE,
    LENGTH,
    NUMERIC_SCALE,
    IS_NULLABLE,
    CCSID,
    TRIM(COLUMN_HEADING) AS COLUMN_HEADING,
    TRIM(COLUMN_TEXT) AS COLUMN_TEXT
  FROM QSYS2.SYSCOLUMNS2
  WHERE SYSTEM_TABLE_SCHEMA = ? AND SYSTEM_TABLE_NAME = ?
  ORDER BY ORDINAL_POSITION`;

function str(v) {
  return v == null ? '' : String(v).trim();
}

function num(v) {
  if (v == null || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function mapFfdRow(r, i) {
  const code = str(r.WHFLDT);
  let dataType = FFD_TYPES[code] || code;
  const varlen = str(r.WHVARL) === 'Y';
  if (varlen && dataType === 'CHAR') dataType = 'VARCHAR';
  if (varlen && dataType === 'GRAPHIC') dataType = 'VARGRAPHIC';
  const digits = num(r.WHFLDD);
  const bytes = num(r.WHFLDB);
  const isNum = NUMERIC.has(dataType) && digits;
  let length = isNum ? digits : bytes;
  if (varlen && length != null) length = Math.max(0, length - 2);
  const headings = [r.WHCHD1, r.WHCHD2, r.WHCHD3].map(str).filter(Boolean).join(' ');
  const ibo = num(r.WHIBO);
  const obo = num(r.WHFOBO);
  return {
    format: str(r.WHNAME),
    position: i + 1,
    systemName: str(r.WHFLDE) || str(r.WHFLDI),
    sqlName: str(r.WHALIS),
    dataType,
    length,
    scale: isNum ? num(r.WHFLDP) : null,
    bytes,
    bufferPos: ibo || obo || null,
    nullable: str(r.WHNULL) === 'Y' ? 'Y' : 'N',
    heading: headings,
    text: str(r.WHFTXT),
    editCode: str(r.WHECDE),
    refFile: str(r.WHRFIL),
    refField: str(r.WHRFLD),
    ccsid: num(r.WHCCSI) || null
  };
}

function mapSysColumnsRow(r) {
  const dataType = str(r.DATA_TYPE);
  return {
    format: '',
    position: num(r.ORDINAL_POSITION),
    systemName: str(r.SYSTEM_COLUMN_NAME),
    sqlName: str(r.COLUMN_NAME),
    dataType,
    length: num(r.LENGTH),
    scale: NUMERIC.has(dataType) ? num(r.NUMERIC_SCALE) : null,
    bufferPos: null,
    nullable: str(r.IS_NULLABLE) === 'Y' ? 'Y' : 'N',
    heading: str(r.COLUMN_HEADING),
    text: str(r.COLUMN_TEXT),
    editCode: '',
    refFile: '',
    refField: '',
    ccsid: num(r.CCSID)
  };
}

/** Numérote les positions par format (fichiers multi-formats : LF joints, DSPF, PRTF). */
function renumber(fields) {
  const counters = new Map();
  for (const f of fields) {
    const c = (counters.get(f.format) || 0) + 1;
    counters.set(f.format, c);
    f.position = c;
  }
  return fields;
}

async function readFields(conn, lib, file) {
  await conn.tryCmd('DLTF FILE(QTEMP/FFD)');
  const res = await conn.tryCmd(`DSPFFD FILE(${lib}/${file}) OUTPUT(*OUTFILE) OUTFILE(QTEMP/FFD)`);
  if (!res.ok) return { ok: false, error: res.error, id: res.id };
  const rows = await conn.query('SELECT * FROM QTEMP.FFD');
  return { ok: true, fields: renumber(rows.map(mapFfdRow)) };
}

async function readKeys(conn, lib, file, warnings) {
  await conn.tryCmd('DLTF FILE(QTEMP/ACCP)');
  const res = await conn.tryCmd(`DSPFD FILE(${lib}/${file}) TYPE(*ACCPTH) OUTPUT(*OUTFILE) OUTFILE(QTEMP/ACCP)`);
  if (!res.ok) {
    warnings.push(message('warn.keys', { detail: `${res.id ? res.id + ' ' : ''}${firstLine(res.error)}` }));
    return { accessPath: null, keys: [] };
  }
  const rows = await conn.query('SELECT * FROM QTEMP.ACCP');
  if (rows.length === 0) return { accessPath: null, keys: [] };
  const first = rows[0];
  const type = str(first.APACCP);
  const accessPath = { type, unique: str(first.APUNIQ) === 'Y' };
  if (type !== 'K') return { accessPath, keys: [] };
  const keys = rows
    .filter(r => str(r.APKEYF))
    .map(r => ({
      keyPos: num(r.APKEYN),
      columnName: str(r.APKEYF),
      ordering: str(r.APKSEQ) || 'A',
      format: str(r.APBOLF)
    }));
  return { accessPath, keys };
}

/**
 * @param conn connexion dédiée (déjà en exclusivité)
 * @param {{library?: string, file: string, objAttribute?: string, libraries: string[]}} req
 */
async function describeFile(conn, { library, file, objAttribute, libraries }) {
  const candidates = [];
  if (library && isIbmiName(library)) candidates.push(String(library).trim().toUpperCase());
  for (const l of libraries || []) if (!candidates.includes(l)) candidates.push(l);

  const warnings = [];
  const attr = str(objAttribute).toUpperCase();
  const isDb = !attr || DB_ATTRS.has(attr);
  let lastError = '';

  for (const lib of candidates) {
    const ffd = await readFields(conn, lib, file);
    let fields = ffd.ok ? ffd.fields : null;

    if (!fields && isDb) {
      try {
        const rows = await conn.query(SYSCOLUMNS_SQL, [lib, file]);
        if (rows.length) {
          fields = rows.map(mapSysColumnsRow);
          warnings.push(message('warn.ffdFallback', { detail: ffd.id || firstLine(ffd.error) }));
        }
      } catch (err) {
        lastError = firstLine(errorText(err));
      }
    }
    if (!fields) {
      lastError = lastError || `${ffd.id ? ffd.id + ' ' : ''}${firstLine(ffd.error)}`;
      continue;
    }

    let keyInfo = { accessPath: null, keys: [] };
    if (isDb) keyInfo = await readKeys(conn, lib, file, warnings);

    return { library: lib, file, accessPath: keyInfo.accessPath, keys: keyInfo.keys, fields, warnings };
  }

  return {
    library: candidates[0] || '',
    file,
    accessPath: null,
    keys: [],
    fields: [],
    warnings,
    notFound: true,
    error: message('err.fileNotFound', {
      file,
      libs: candidates.length ? candidates.join(', ') : { key: 'err.noLibrary' },
      detail: lastError ? ` (${lastError})` : ''
    })
  };
}

module.exports = { describeFile, mapFfdRow };
