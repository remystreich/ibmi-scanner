'use strict';

/** Module complémentaire : liens vers le wiki dans l'interface du scanner. */

const path = require('path');
const express = require('express');

module.exports = function wikiLinks(app) {
  app.use('/wiki-links', express.static(path.join(__dirname, 'public')));
};
