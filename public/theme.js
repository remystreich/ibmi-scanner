/* Thème clair / sombre. Chargé dans <head> pour éviter un éclair clair à l'ouverture. */
(function () {
  'use strict';

  const KEY = 'ibmi-explorer-theme';
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  let choice = null;
  try { choice = localStorage.getItem(KEY); } catch (_) { /* stockage indisponible */ }
  let button = null;

  const isDark = () => (choice ? choice === 'dark' : system.matches);

  function apply() {
    document.documentElement.dataset.theme = isDark() ? 'dark' : 'light';
    if (!button) return;
    button.textContent = isDark() ? 'Thème clair' : 'Thème sombre';
    button.setAttribute('aria-pressed', String(isDark()));
  }

  apply();
  // Sans choix explicite, le thème suit le réglage du système
  system.addEventListener('change', apply);

  document.addEventListener('DOMContentLoaded', () => {
    const actions = document.querySelector('.header-actions');
    if (!actions) return;
    button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn';
    button.id = 'btnTheme';
    button.addEventListener('click', () => {
      choice = isDark() ? 'light' : 'dark';
      try { localStorage.setItem(KEY, choice); } catch (_) { /* le choix vaut pour cette page */ }
      apply();
    });
    actions.append(button);
    apply();
  });
})();
