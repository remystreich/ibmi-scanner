'use strict';

/**
 * Client IBM i simulé (IBMI_MOCK=1) : reproduit le comportement de QCMDEXC + QTEMP
 * et des vues QSYS2 utilisées par l'application, sur une petite application fictive.
 *
 * Bibliothèques : APPPGM (programmes), APPPTF (correctifs prioritaires), APPDTA (données).
 * Pour tester les erreurs : mot de passe « bad » → refus ; hôte « unreachable » → hôte injoignable.
 */

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/* ------------------------------------------------------------------ */
/* Jeu de données fictif                                               */
/* ------------------------------------------------------------------ */

// [nom, type, attribut, sqlType, texte, taille]
const OBJECTS = {
  APPDTA: [
    ['CUSTMAS', '*FILE', 'PF', '', 'Fichier des clients', 131072],
    ['CUSTMASL1', '*FILE', 'LF', '', 'Clients par raison sociale', 40960],
    ['ORDHDR', '*FILE', 'PF', '', 'En-têtes de commandes', 524288],
    ['ORDHDRL1', '*FILE', 'LF', '', 'Commandes par client et date', 98304],
    ['ORDLIN', '*FILE', 'PF', '', 'Lignes de commandes', 1048576],
    ['ITEMMAS', '*FILE', 'PF', '', 'Articles — référentiel', 262144],
    ['STKMVT', '*FILE', 'PF', 'TABLE', 'Mouvements de stock (table SQL)', 2097152],
    ['STKMVTV1', '*FILE', 'LF', 'VIEW', 'Vue SQL des mouvements du jour', 16384],
    ['PARAMS', '*DTAARA', '', '', 'Paramètres société (éléments généraux)', 8192]
  ],
  APPPGM: [
    ['MENU01CL', '*PGM', 'CLLE', '', 'Menu principal — gestion commerciale', 61440],
    ['ORD100CL', '*PGM', 'CLLE', '', 'Lancement de la saisie des commandes', 49152],
    ['ORD100', '*PGM', 'SQLRPGLE', '', 'Saisie des commandes clients (version initiale)', 409600],
    ['CUSSEL', '*PGM', 'RPGLE', '', 'Fenêtre de sélection client', 131072],
    ['ITMSEL', '*PGM', 'RPGLE', '', 'Fenêtre de sélection article', 126976],
    ['INV200CL', '*PGM', 'CLP', '', 'Lancement de l\'édition des factures', 36864],
    ['INV200', '*PGM', 'RPG', '', 'Édition des factures clients', 221184],
    ['CUS300', '*PGM', 'CBLLE', '', 'Gestion des clients (COBOL)', 286720],
    ['STK400', '*PGM', 'RPGLE', '', 'Saisie des mouvements de stock', 237568],
    ['MSGUTIL', '*PGM', 'CLLE', '', 'Utilitaire d\'envoi de messages', 28672],
    ['RPTSTAT', '*PGM', 'RPGLE', '', 'Statistiques des ventes — état mensuel', 172032],
    ['DATEUTIL', '*SRVPGM', 'RPGLE', '', 'Fonctions de calcul sur les dates', 98304],
    ['MENU01D', '*FILE', 'DSPF', '', 'Écran du menu principal', 24576],
    ['ORD100D', '*FILE', 'DSPF', '', 'Écrans de saisie des commandes', 61440],
    ['CUSSELD', '*FILE', 'DSPF', '', 'Fenêtre de sélection client', 20480],
    ['ITMSELD', '*FILE', 'DSPF', '', 'Fenêtre de sélection article', 20480],
    ['CUS300D', '*FILE', 'DSPF', '', 'Écrans de gestion des clients', 40960],
    ['STK400D', '*FILE', 'DSPF', '', 'Écran des mouvements de stock', 28672],
    ['INV200P', '*FILE', 'PRTF', '', 'Facture client', 16384],
    ['RPTSTATP', '*FILE', 'PRTF', '', 'État statistique mensuel', 16384]
  ],
  APPPTF: [
    ['ORD100', '*PGM', 'SQLRPGLE', '', 'Saisie des commandes clients (correctif stock)', 425984],
    ['ORD110', '*PGM', 'RPGLE', '', 'Duplication d\'une commande', 114688]
  ]
};

// Références par programme : [fichier/objet, type, bibliothèque WHLNAM, usage, formats]
const REFS = {
  'APPPGM/MENU01CL': { type: 'P', refs: [
    ['MENU01D', '*FILE', '*LIBL', '1', 'MENU01R'],
    ['ORD100CL', '*PGM', '*LIBL', '0', ''],
    ['INV200CL', '*PGM', '*LIBL', '0', ''],
    ['CUS300', '*PGM', '*LIBL', '0', ''],
    ['STK400', '*PGM', '*LIBL', '0', '']
  ] },
  'APPPGM/ORD100CL': { type: 'P', refs: [
    ['ORDHDR', '*FILE', 'APPDTA', '8', ''],
    ['PARAMS', '*DTAARA', '*LIBL', '0', ''],
    ['ORD100', '*PGM', '*LIBL', '0', '']
  ] },
  'APPPGM/ORD100': { type: 'P', refs: [
    ['ORD100D', '*FILE', 'APPPGM', '3', 'ORD100E1,ORD100E2,ORD100SF'],
    ['CUSTMAS', '*FILE', 'APPDTAOLD', '1', 'CUSTMASR'],
    ['ORDHDR', '*FILE', 'APPDTAOLD', '6', 'ORDHDRR'],
    ['ORDLIN', '*FILE', 'APPDTAOLD', '6', 'ORDLINR'],
    ['ITEMMAS', '*FILE', 'APPDTAOLD', '1', 'ITEMMASR'],
    ['TAXRATE', '*FILE', 'COMLIB', '1', 'TAXRATER'],
    ['CUSSEL', '*PGM', '*LIBL', '0', ''],
    ['ITMSEL', '*PGM', '*LIBL', '0', '']
  ] },
  'APPPTF/ORD100': { type: 'P', refs: [
    ['ORD100D', '*FILE', 'APPPGM', '3', 'ORD100E1,ORD100E2,ORD100SF'],
    ['CUSTMAS', '*FILE', '*LIBL', '1', 'CUSTMASR'],
    ['ORDHDR', '*FILE', '*LIBL', '6', 'ORDHDRR'],
    ['ORDLIN', '*FILE', '*LIBL', '6', 'ORDLINR'],
    ['ITEMMAS', '*FILE', '*LIBL', '1', 'ITEMMASR'],
    ['STKMVT', '*FILE', '*LIBL', '2', 'STKMVT'],
    ['TAXRATE', '*FILE', 'COMLIB', '1', 'TAXRATER'],
    ['CUSSEL', '*PGM', '*LIBL', '0', ''],
    ['ITMSEL', '*PGM', '*LIBL', '0', '']
  ] },
  'APPPTF/ORD110': { type: 'P', refs: [
    ['ORDHDR', '*FILE', '*LIBL', '6', 'ORDHDRR'],
    ['ORDLIN', '*FILE', '*LIBL', '6', 'ORDLINR'],
    ['MSGUTIL', '*PGM', '*LIBL', '0', '']
  ] },
  'APPPGM/CUSSEL': { type: 'P', refs: [
    ['CUSSELD', '*FILE', '*LIBL', '3', 'CUSSELW,CUSSELSF'],
    ['CUSTMASL1', '*FILE', '*LIBL', '1', 'CUSTMASR']
  ] },
  'APPPGM/ITMSEL': { type: 'P', refs: [
    ['ITMSELD', '*FILE', '*LIBL', '3', 'ITMSELW,ITMSELSF'],
    ['ITEMMAS', '*FILE', '*LIBL', '1', 'ITEMMASR']
  ] },
  'APPPGM/INV200CL': { type: 'P', refs: [
    ['INV200', '*PGM', '*LIBL', '0', ''],
    ['MSGUTIL', '*PGM', '*LIBL', '0', ''],
    ['INV200P', '*FILE', '*LIBL', '8', '']
  ] },
  'APPPGM/INV200': { type: 'P', refs: [
    ['ORDHDRL1', '*FILE', '*LIBL', '4', 'ORDHDRR'],
    ['ORDLIN', '*FILE', '*LIBL', '1', 'ORDLINR'],
    ['CUSTMAS', '*FILE', '*LIBL', '1', 'CUSTMASR'],
    ['INV200P', '*FILE', '*LIBL', '2', 'ENTETE,LIGNE,TOTAL'],
    ['PARAMS', '*DTAARA', '*LIBL', '0', ''],
    ['MSGUTIL', '*PGM', '*LIBL', '0', '']
  ] },
  'APPPGM/CUS300': { type: 'P', refs: [
    ['CUS300D', '*FILE', '*LIBL', '3', 'CUS300E1,CUS300SF'],
    ['CUSTMAS', '*FILE', '*LIBL', '4', 'CUSTMASR'],
    ['CUSSEL', '*PGM', '*LIBL', '0', '']
  ] },
  'APPPGM/STK400': { type: 'P', refs: [
    ['STK400D', '*FILE', '*LIBL', '3', 'STK400E1'],
    ['STKMVT', '*FILE', '*LIBL', '6', 'STKMVT'],
    ['STKMVTV1', '*FILE', '*LIBL', '1', 'STKMVTV1'],
    ['ITEMMAS', '*FILE', '*LIBL', '4', 'ITEMMASR'],
    ['ITMSEL', '*PGM', '*LIBL', '0', ''],
    ['MSGUTIL', '*PGM', '*LIBL', '0', '']
  ] },
  'APPPGM/MSGUTIL': { type: 'P', refs: [
    ['QCMDEXC', '*PGM', 'QSYS', '0', '']
  ] },
  'APPPGM/RPTSTAT': { type: 'P', refs: [
    ['ORDHDR', '*FILE', '*LIBL', '1', 'ORDHDRR'],
    ['ORDLIN', '*FILE', '*LIBL', '1', 'ORDLINR'],
    ['RPTSTATP', '*FILE', '*LIBL', '2', 'ENTETE,DETAIL'],
    ['*VARIABLE', '*PGM', '', '0', '']
  ] },
  'APPPGM/DATEUTIL': { type: 'V', refs: [
    ['PARAMS', '*DTAARA', '*LIBL', '0', '']
  ] }
};

const BINDINGS = [
  ['APPPGM', 'ORD100', 'APPPGM', 'DATEUTIL'],
  ['APPPTF', 'ORD100', 'APPPGM', 'DATEUTIL'],
  ['APPPGM', 'STK400', '*LIBL', 'DATEUTIL'],
  ['APPPGM', 'RPTSTAT', 'APPPGM', 'DATEUTIL']
];

const DBR = [
  ['CUSTMAS', 'APPDTA', 'CUSTMASL1', 'APPDTA', 'D'],
  ['ORDHDR', 'APPDTA', 'ORDHDRL1', 'APPDTA', 'D'],
  ['STKMVT', 'APPDTA', 'STKMVTV1', 'APPDTA', 'V']
];

// Champs : [nom, type FFD, octets, chiffres, décimales, texte, en-tête, alias]
const F = (name, t, len, dec, text, head, alias = '') => {
  const isNum = 'PSB'.includes(t);
  const bytes = t === 'P' ? Math.floor(len / 2) + 1 : (t === 'B' ? (len <= 4 ? 2 : 4) : (t === 'L' ? 10 : (t === 'Z' ? 26 : len)));
  return { name, t, bytes, digits: isNum ? len : 0, dec: isNum ? dec : 0, text, head, alias };
};

const CUST_FIELDS = [
  F('CUSNO', 'P', 7, 0, 'Numéro de client', 'N° client', 'CUSTOMER_NUMBER'),
  F('CUSNAM', 'A', 35, 0, 'Raison sociale', 'Raison sociale', 'CUSTOMER_NAME'),
  F('CUSAD1', 'A', 35, 0, 'Adresse — ligne 1', 'Adresse 1'),
  F('CUSCPO', 'A', 5, 0, 'Code postal', 'Code postal'),
  F('CUSVIL', 'A', 30, 0, 'Ville', 'Ville'),
  F('CUSENC', 'P', 11, 2, 'Encours autorisé (€)', 'Encours'),
  F('CUSDCR', 'L', 10, 0, 'Date de création', 'Créé le')
];
const ORDHDR_FIELDS = [
  F('ORDNO', 'P', 9, 0, 'Numéro de commande', 'N° cde', 'ORDER_NUMBER'),
  F('CUSNO', 'P', 7, 0, 'Numéro de client', 'N° client'),
  F('ORDDAT', 'L', 10, 0, 'Date de commande', 'Date cde'),
  F('ORDSTS', 'A', 1, 0, 'Statut (E=en cours, F=facturée)', 'Statut'),
  F('ORDTHT', 'P', 13, 2, 'Total hors taxes', 'Total HT')
];
const ORDLIN_FIELDS = [
  F('ORDNO', 'P', 9, 0, 'Numéro de commande', 'N° cde'),
  F('LINNO', 'P', 3, 0, 'Numéro de ligne', 'Ligne'),
  F('ITMNO', 'A', 15, 0, 'Code article', 'Article'),
  F('LINQTE', 'P', 9, 3, 'Quantité commandée', 'Quantité'),
  F('LINPUN', 'P', 11, 4, 'Prix unitaire', 'P.U.'),
  F('LINREM', 'S', 5, 2, 'Remise (%)', 'Remise %')
];
const ITEM_FIELDS = [
  F('ITMNO', 'A', 15, 0, 'Code article', 'Article', 'ITEM_NUMBER'),
  F('ITMDES', 'A', 50, 0, 'Désignation', 'Désignation'),
  F('ITMFAM', 'A', 3, 0, 'Famille', 'Famille'),
  F('ITMPRX', 'P', 11, 4, 'Prix de vente', 'Prix'),
  F('ITMSTK', 'P', 11, 3, 'Stock disponible', 'Stock')
];
const STK_FIELDS = [
  F('MVTID', 'B', 9, 0, 'Identifiant du mouvement', 'ID', 'MOVEMENT_ID'),
  F('ITMNO', 'A', 15, 0, 'Code article', 'Article', 'ITEM_NUMBER'),
  F('MVTTYP', 'A', 1, 0, 'Type (E=entrée, S=sortie)', 'Type', 'MOVEMENT_TYPE'),
  F('MVTQTE', 'P', 11, 3, 'Quantité', 'Quantité', 'QUANTITY'),
  F('MVTTS', 'Z', 26, 0, 'Horodatage', 'Horodatage', 'MOVEMENT_TS')
];
const SCREEN = (fmt, fields) => fields.map(f => ({ ...f, fmt }));

const FILE_DEFS = {
  'APPDTA/CUSTMAS': { fmt: 'CUSTMASR', fields: CUST_FIELDS, keys: { type: 'K', uniq: 'Y', keys: [['CUSNO', 'A']] } },
  'APPDTA/CUSTMASL1': { fmt: 'CUSTMASR', fields: CUST_FIELDS, keys: { type: 'K', uniq: 'N', keys: [['CUSNAM', 'A'], ['CUSNO', 'A']] } },
  'APPDTA/ORDHDR': { fmt: 'ORDHDRR', fields: ORDHDR_FIELDS, keys: { type: 'K', uniq: 'Y', keys: [['ORDNO', 'A']] } },
  'APPDTA/ORDHDRL1': { fmt: 'ORDHDRR', fields: ORDHDR_FIELDS, keys: { type: 'K', uniq: 'N', keys: [['CUSNO', 'A'], ['ORDDAT', 'D']] } },
  'APPDTA/ORDLIN': { fmt: 'ORDLINR', fields: ORDLIN_FIELDS, keys: { type: 'K', uniq: 'Y', keys: [['ORDNO', 'A'], ['LINNO', 'A']] } },
  'APPDTA/ITEMMAS': { fmt: 'ITEMMASR', fields: ITEM_FIELDS, keys: { type: 'K', uniq: 'Y', keys: [['ITMNO', 'A']] } },
  'APPDTA/STKMVT': { fmt: 'STKMVT', fields: STK_FIELDS, keys: { type: 'A', uniq: 'N', keys: [] } },
  'APPDTA/STKMVTV1': { fmt: 'STKMVTV1', fields: STK_FIELDS, keys: { type: 'A', uniq: 'N', keys: [] } },
  'APPPGM/ORD100D': { multi: [
    ...SCREEN('ORD100E1', [F('ZCUSNO', 'S', 7, 0, 'Client saisi', ''), F('ZCUSNAM', 'A', 35, 0, 'Raison sociale affichée', ''), F('ZMSG', 'A', 78, 0, 'Message d\'erreur', '')]),
    ...SCREEN('ORD100SF', [F('SITMNO', 'A', 15, 0, 'Article', ''), F('SQTE', 'S', 9, 3, 'Quantité', ''), F('SOPT', 'A', 1, 0, 'Option', '')])
  ] },
  'APPPGM/INV200P': { multi: [
    ...SCREEN('ENTETE', [F('PCUSNAM', 'A', 35, 0, 'Raison sociale', ''), F('PORDNO', 'S', 9, 0, 'N° de commande', '')]),
    ...SCREEN('LIGNE', [F('PITMDES', 'A', 50, 0, 'Désignation', ''), F('PMNT', 'S', 13, 2, 'Montant', '')])
  ] }
};

/* ------------------------------------------------------------------ */
/* Simulation                                                          */
/* ------------------------------------------------------------------ */

function ibmiError(id, text) {
  const e = new Error(`[SQL0443] Programme déclencheur ou routine externe en erreur. ${id} ${text}`);
  e.cause = { message: `${id} ${text}` };
  return e;
}

function libObjects(lib) {
  return OBJECTS[lib] || null;
}

function refpgmRows(lib) {
  const rows = [];
  const pgms = (libObjects(lib) || []).filter(o => o[1] === '*PGM' || o[1] === '*SRVPGM');
  for (const [name, type, , , text] of pgms) {
    const def = REFS[`${lib}/${name}`] || { type: type === '*SRVPGM' ? 'V' : 'P', refs: [] };
    const base = {
      WHLIB: lib, WHPNAM: name, WHTEXT: text, WHDTTM: '1261130134151', WHSPKG: def.type
    };
    if (def.refs.length === 0) {
      rows.push({ ...base, WHFNUM: 0, WHFNAM: '', WHLNAM: '', WHSNAM: '', WHRFNO: 0, WHFUSG: '0', WHRFNM: '', WHRFSN: '', WHRFFN: 0, WHOBJT: '', WHOTYP: '' });
      continue;
    }
    def.refs.forEach(([obj, otype, rlib, usage, formats], i) => {
      const fmts = formats ? formats.split(',') : [''];
      fmts.forEach((fmt, j) => {
        rows.push({
          ...base, WHFNUM: i + 1, WHFNAM: obj, WHLNAM: rlib, WHSNAM: obj, WHRFNO: j + 1,
          WHFUSG: usage, WHRFNM: fmt, WHRFSN: fmt, WHRFFN: fmt ? 5 : 0,
          WHOBJT: otype === '*FILE' ? 'F' : (otype === '*DTAARA' ? 'D' : 'P'), WHOTYP: otype
        });
      });
    });
  }
  return rows;
}

function ffdRows(lib, file) {
  const def = FILE_DEFS[`${lib}/${file}`];
  const obj = (libObjects(lib) || []).find(o => o[0] === file && o[1] === '*FILE');
  if (!obj) return null;
  const fields = def ? (def.multi || def.fields.map(f => ({ ...f, fmt: def.fmt })))
    : [{ ...F('DATA', 'A', 80, 0, 'Zone de données', ''), fmt: file + 'R' }];
  let pos = 1;
  let lastFmt = null;
  return fields.map(f => {
    if (f.fmt !== lastFmt) { pos = 1; lastFmt = f.fmt; }
    const row = {
      WHFILE: file, WHLIB: lib, WHNAME: f.fmt, WHFLDE: f.name, WHFLDI: f.name, WHFLDT: f.t,
      WHFLDB: f.bytes, WHFLDD: f.digits, WHFLDP: f.dec, WHIBO: pos, WHFOBO: pos,
      WHFTXT: f.text, WHCHD1: f.head, WHCHD2: '', WHCHD3: '', WHECDE: f.digits ? 'Z' : '',
      WHNULL: 'N', WHVARL: 'N', WHCCSI: f.t === 'A' ? 297 : 0, WHALIS: f.alias, WHRFIL: '', WHRFLD: ''
    };
    pos += f.bytes;
    return row;
  });
}

function accpRows(lib, file) {
  const def = FILE_DEFS[`${lib}/${file}`];
  if (!def || !def.keys) return [];
  const k = def.keys;
  if (k.keys.length === 0) {
    return [{ APFILE: file, APLIB: lib, APACCP: k.type, APUNIQ: k.uniq, APKEYN: 0, APKEYF: '', APKSEQ: '', APBOLF: def.fmt }];
  }
  return k.keys.map(([f, seq], i) => ({
    APFILE: file, APLIB: lib, APACCP: k.type, APUNIQ: k.uniq, APKEYN: i + 1, APKEYF: f, APKSEQ: seq, APBOLF: def.fmt
  }));
}

// Programmes ILE : DSPOBJD ne donne pas de source, elle est enregistrée par module
const ILE_ATTRIBUTES = ['RPGLE', 'SQLRPGLE', 'CBLLE', 'SQLCBLLE', 'CLLE', 'CLE'];
function isIle(type, attr) {
  return type === '*SRVPGM' || (type === '*PGM' && ILE_ATTRIBUTES.includes(attr));
}

function sourceFileFor(attr) {
  if (attr.startsWith('CL')) return 'QCLSRC';
  if (['PF', 'LF', 'DSPF', 'PRTF'].includes(attr)) return 'QDDSSRC';
  return attr.includes('CBL') ? 'QCBLLESRC' : 'QRPGLESRC';
}

function sourceLibraryFor(lib) {
  return lib.replace(/PTF$/, 'PGM') + 'SRC'.slice(0, Math.max(0, 10 - lib.length));
}

// Modules particuliers (les autres programmes ILE ont un module unique du même nom)
const MODULES = {
  'APPPGM/DATEUTIL': [
    { module: 'DATEUTIL', attr: 'RPGLE' },
    { module: 'DATECVT', attr: 'RPGLE' },
    { module: 'DATEHOL', attr: 'SQLRPGLE' }
  ],
  'APPPGM/STK400': [{ module: 'STK400', attr: 'RPGLE', stmf: '/home/dev/app/qrpglesrc/stk400.rpgle' }]
};

function boundModuleRows(lib, pgm, objType) {
  const obj = (libObjects(lib) || []).find(o => o[0] === pgm && o[1] === objType);
  if (!obj || !isIle(obj[1], obj[2])) return [];
  const mods = MODULES[`${lib}/${pgm}`] || [{ module: pgm, attr: obj[2] }];
  const rows = mods.map(m => ({
    MODLIB: 'QTEMP', MODNAME: m.module, MODATTR: m.attr,
    SRCLIB: m.stmf ? null : sourceLibraryFor(lib), SRCFILE: m.stmf ? null : sourceFileFor(m.attr),
    SRCMBR: m.stmf ? null : m.module, SRCSTMF: m.stmf || null,
    SRCCHG: '2026-10-21 15:42:10'
  }));
  // Module généré par le compilateur, sans langage ni source (filtré par l'application)
  if (obj[2] === 'SQLRPGLE') rows.push({ MODLIB: 'QTEMP', MODNAME: 'Q_GEN_MOD', MODATTR: null, SRCLIB: null, SRCFILE: null, SRCMBR: null, SRCSTMF: null, SRCCHG: null });
  return rows;
}

function objStatRows(lib) {
  return libObjects(lib).map(([name, type, attr, sqlType, text, size], i) => ({
    OBJNAME: name, OBJTYPE: type, OBJATTRIBUTE: attr, SQL_OBJECT_TYPE: sqlType, OBJTEXT: text,
    OBJSIZE: size, OBJOWNER: lib === 'APPDTA' ? 'APPOWNER' : 'QPGMR',
    OBJCREATED: `2024-0${(i % 9) + 1}-1${i % 9} 10:2${i % 9}:00`,
    CHANGE_TIMESTAMP: `2026-0${(i % 9) + 1}-0${(i % 9) + 1} 16:4${i % 9}:12`,
    LAST_USED_TIMESTAMP: i % 5 === 4 ? null : `2026-11-${10 + (i % 19)} 08:1${i % 9}:00`,
    DAYS_USED_COUNT: (i * 37) % 400,
    SOURCE_FILE: noSource(type, attr) ? '' : sourceFileFor(attr),
    SOURCE_LIBRARY: noSource(type, attr) ? '' : sourceLibraryFor(lib),
    SOURCE_MEMBER: noSource(type, attr) ? '' : name
  }));
}

function noSource(type, attr) {
  return type === '*DTAARA' || isIle(type, attr);
}

function createMockConnection() {
  const qtemp = new Map();

  function needFile(name) {
    if (!qtemp.has(name)) throw new Error(`[SQL0204] ${name} de type *FILE dans QTEMP non trouvé.`);
    return qtemp.get(name);
  }

  function runCommand(cmd) {
    let m;
    if ((m = cmd.match(/^DLTF FILE\(QTEMP\/(\w+)\)/))) {
      if (!qtemp.delete(m[1])) throw ibmiError('CPF2105', `Objet ${m[1]} de QTEMP type *FILE non trouvé.`);
      return;
    }
    if ((m = cmd.match(/^DSPPGMREF PGM\((\w+)\/\*ALL\).*OUTFILE\(QTEMP\/(\w+)\)/))) {
      const lib = m[1];
      if (!libObjects(lib)) throw ibmiError('CPF9810', `Bibliothèque ${lib} non trouvée.`);
      const rows = refpgmRows(lib);
      if (rows.length === 0) throw ibmiError('CPF3033', `Objet *ALL de type *PGM non trouvé dans ${lib}.`);
      qtemp.set(m[2], (qtemp.get(m[2]) || []).concat(rows));
      return;
    }
    if ((m = cmd.match(/^DSPDBR FILE\((\w+)\/\*ALL\).*OUTFILE\(QTEMP\/(\w+)\)/))) {
      const lib = m[1];
      if (!libObjects(lib)) throw ibmiError('CPF9810', `Bibliothèque ${lib} non trouvée.`);
      const rows = DBR.filter(d => d[1] === lib).map(([f, l, df, dl, t]) => ({
        WHRFI: f, WHRLI: l, WHREFI: df, WHRELI: dl, WHTYPE: t
      }));
      if (rows.length === 0) throw ibmiError('CPF3012', `Aucun fichier base de données dans ${lib}.`);
      qtemp.set(m[2], (qtemp.get(m[2]) || []).concat(rows));
      return;
    }
    if ((m = cmd.match(/^DSPFFD FILE\((\w+)\/(\w+)\).*OUTFILE\(QTEMP\/(\w+)\)/))) {
      const rows = ffdRows(m[1], m[2]);
      if (!rows) throw ibmiError('CPF3012', `Fichier ${m[2]} de ${m[1]} non trouvé.`);
      qtemp.set(m[3], rows);
      return;
    }
    if ((m = cmd.match(/^DSPFD FILE\((\w+)\/(\w+)\) TYPE\(\*ACCPTH\).*OUTFILE\(QTEMP\/(\w+)\)/))) {
      if (!ffdRows(m[1], m[2])) throw ibmiError('CPF3012', `Fichier ${m[2]} de ${m[1]} non trouvé.`);
      qtemp.set(m[3], accpRows(m[1], m[2]));
      return;
    }
    throw ibmiError('CPD0030', `Commande non simulée : ${cmd.slice(0, 40)}`);
  }

  return {
    async update(sql) {
      await sleep(25);
      const m = sql.match(/QCMDEXC\('([\s\S]*)'\)/);
      if (!m) throw new Error('[SQL0104] Instruction non simulée.');
      runCommand(m[1].replace(/''/g, "'"));
      return 0;
    },
    async query(sql, params = []) {
      await sleep(25);
      const qt = sql.match(/FROM QTEMP\.(\w+)/);
      if (qt) {
        const rows = needFile(qt[1]);
        if (qt[1] === 'REFPGM' && !/WHSPKG/.test(sql)) return rows.map(({ WHSPKG, ...r }) => r); // eslint-disable-line no-unused-vars
        return rows.map(r => ({ ...r }));
      }
      if (/OBJECT_STATISTICS/.test(sql)) {
        if (!libObjects(params[0])) throw ibmiError('CPF9810', `Bibliothèque ${params[0]} non trouvée.`);
        return objStatRows(params[0]);
      }
      if (/BOUND_SRVPGM_INFO/.test(sql)) {
        return BINDINGS.filter(b => b[0] === params[0]).map(([l, p, sl, s]) => ({
          PGMLIB: l, PGMNAME: p, PGMTYPE: '*PGM', SRVLIB: sl, SRVNAME: s
        }));
      }
      if (/SYSCOLUMNS2/.test(sql)) return [];
      if (/BOUND_MODULE_INFO/.test(sql)) return boundModuleRows(params[0], params[1], params[2]);
      if (/SYSPARTITIONSTAT/.test(sql)) {
        // Membres sources fictifs : même nom que l'objet, type = attribut de l'objet
        const mod = Object.values(MODULES).flat().find(m => m.module === params[2]);
        if (mod) return [{ SOURCE_TYPE: mod.attr }];
        const obj = Object.values(OBJECTS).flat().find(o => o[0] === params[2] && o[1] !== '*DTAARA');
        return obj ? [{ SOURCE_TYPE: obj[2] }] : [];
      }
      throw new Error('[SQL0104] Requête non simulée.');
    },
    close() {}
  };
}

async function connect({ host, password }) {
  await sleep(300);
  if (/unreachable/i.test(host)) throw new Error('java.net.UnknownHostException: ' + host);
  if (password === 'bad') throw new Error('Password is incorrect. (CPF2234)');
  return createMockConnection();
}

module.exports = { connect };
