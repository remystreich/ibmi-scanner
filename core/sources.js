'use strict';

/**
 * Sources des objets.
 *
 * * Objets OPM, fichiers, commandes : le membre source est donné par OBJECT_STATISTICS
 *   (SOURCE_LIBRARY / SOURCE_FILE / SOURCE_MEMBER).
 * * Programmes et programmes de service ILE : la source est enregistrée par module.
 *   QSYS2.BOUND_MODULE_INFO donne, pour chaque module lié, son membre source ou son
 *   fichier de l'IFS (SOURCE_STREAM_FILE_PATH).
 *
 * Le type du membre (RPGLE, CLLE, DSPF…) est lu dans SYSPARTITIONSTAT pour ouvrir le
 * membre avec le bon langage.
 */

const { AppError, ibmiName } = require('./validate');
const { errorText, firstLine } = require('./connection');

const SOURCE_TYPE_SQL = `
  SELECT TRIM(SOURCE_TYPE) AS SOURCE_TYPE
  FROM QSYS2.SYSPARTITIONSTAT
  WHERE SYSTEM_TABLE_SCHEMA = ? AND SYSTEM_TABLE_NAME = ? AND SYSTEM_TABLE_MEMBER = ?`;

const BOUND_MODULES_SQL = `
  SELECT TRIM(BOUND_MODULE_LIBRARY) AS MODLIB, TRIM(BOUND_MODULE) AS MODNAME,
         TRIM(MODULE_ATTRIBUTE) AS MODATTR,
         TRIM(SOURCE_FILE_LIBRARY) AS SRCLIB, TRIM(SOURCE_FILE) AS SRCFILE,
         TRIM(SOURCE_FILE_MEMBER) AS SRCMBR, SOURCE_STREAM_FILE_PATH AS SRCSTMF,
         VARCHAR_FORMAT(SOURCE_CHANGE_TIMESTAMP, 'YYYY-MM-DD HH24:MI:SS') AS SRCCHG
  FROM QSYS2.BOUND_MODULE_INFO
  WHERE PROGRAM_LIBRARY = ? AND PROGRAM_NAME = ? AND OBJECT_TYPE = ?`;

const PROGRAM_OBJECT_TYPES = ['*PGM', '*SRVPGM'];

const str = (v) => (v == null ? '' : String(v).trim());

/**
 * @returns {Promise<{ library, file, member, sourceType, path }>}
 *          path au format Code for IBM i : LIB/FICHIER/MEMBRE.TYPE
 */
async function resolveSourceMember(conn, { library, file, member, fallbackType }) {
  const lib = ibmiName(library, 'Bibliothèque source');
  const spf = ibmiName(file, 'Fichier source');
  const mbr = ibmiName(member, 'Membre source');
  let sourceType = '';
  try {
    const rows = await conn.query(SOURCE_TYPE_SQL, [lib, spf, mbr]);
    if (rows.length) sourceType = String(rows[0].SOURCE_TYPE || '').trim();
  } catch (_) {
    /* type inconnu : repli sur l'attribut de l'objet ou du module */
  }
  if (!sourceType && fallbackType && /^[A-Z0-9]{1,10}$/i.test(fallbackType)) sourceType = fallbackType;
  const ext = (sourceType || 'MBR').toUpperCase();
  return { library: lib, file: spf, member: mbr, sourceType, path: `${lib}/${spf}/${mbr}.${ext}` };
}

/** Chemin absolu d'un fichier source de l'IFS (tel que renvoyé par BOUND_MODULE_INFO). */
function streamFilePath(value) {
  const v = String(value == null ? '' : value).trim();
  // eslint-disable-next-line no-control-regex
  if (!v.startsWith('/') || v.length > 5000 || /[\u0000-\u001f\u007f]/.test(v) || /(^|\/)\.\.(\/|$)/.test(v)) {
    throw new AppError('BAD_REQUEST', 'Chemin de fichier source IFS invalide.');
  }
  return v;
}

/**
 * Modules liés à un programme ou programme de service ILE, avec leur source.
 * @returns {Promise<{ library, program, objectType, modules: Array<{ library, module, attribute,
 *          sourceLibrary, sourceFile, sourceMember, streamFile, sourceChanged }>, warning? }>}
 */
async function listBoundModules(conn, { library, program, objectType }) {
  const lib = ibmiName(library, 'Bibliothèque');
  const pgm = ibmiName(program, 'Programme');
  const type = String(objectType || '*PGM').trim().toUpperCase();
  if (!PROGRAM_OBJECT_TYPES.includes(type)) {
    throw new AppError('BAD_REQUEST', 'Type d\'objet invalide : *PGM ou *SRVPGM attendu.');
  }
  let rows;
  try {
    rows = await conn.query(BOUND_MODULES_SQL, [lib, pgm, type]);
  } catch (err) {
    return {
      library: lib, program: pgm, objectType: type, modules: [],
      warning: `Modules indisponibles (QSYS2.BOUND_MODULE_INFO) : ${firstLine(errorText(err))}`
    };
  }
  const modules = rows.map(r => {
    const stmf = str(r.SRCSTMF);
    // Un « stream file » /QSYS.LIB/… est un membre : les colonnes SOURCE_FILE* en donnent l'équivalent
    const isQsysPath = /^\/QSYS\.LIB\//i.test(stmf);
    return {
      library: str(r.MODLIB),
      module: str(r.MODNAME),
      attribute: str(r.MODATTR),
      sourceLibrary: str(r.SRCLIB),
      sourceFile: str(r.SRCFILE),
      sourceMember: str(r.SRCMBR),
      streamFile: stmf && !isQsysPath ? stmf : '',
      sourceChanged: str(r.SRCCHG)
    };
  })
    // Modules générés par le système (ni langage ni source) : sans intérêt pour l'utilisateur
    .filter(m => m.attribute || m.sourceMember || m.streamFile);
  return { library: lib, program: pgm, objectType: type, modules };
}

module.exports = { resolveSourceMember, listBoundModules, streamFilePath };
