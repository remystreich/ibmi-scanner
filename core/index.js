'use strict';

/** Logique commune à l'application web et à l'extension VS Code. */

module.exports = {
  ...require('./validate'),
  ...require('./connection'),
  ...require('./cache'),
  ...require('./scanner'),
  ...require('./inspector'),
  ...require('./sources'),
  mock: require('./mockClient')
};
