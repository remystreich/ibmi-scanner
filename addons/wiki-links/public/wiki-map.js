/**
 * Emplacement des pages du wiki. Le scanner ne connaît que des identifiants stables ;
 * le registre « liens.json » du wiki donne le chemin actuel de chaque page.
 * La copie locale sert hors-ligne, ou pour un identifiant absent du registre distant.
 */
(function () {
  'use strict';

  const REPO = 'dylan-bialade/wiki-ibm';
  const REMOTE = `https://raw.githubusercontent.com/${REPO}/main/liens.json`;
  const LOCAL = '/wiki-links/liens.json';
  const PAGE = /^(?!\/)(?!.*\.\.)[\p{L}\p{N}_\-./#]+\.md$/u;

  async function read(url) {
    try {
      const res = await fetch(url, {
        cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(4000)
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return (await res.json()).liens || {};
    } catch (err) {
      console.warn('Registre des liens du wiki illisible : ' + url, err.message);
      return {};
    }
  }

  window.wikiMap = Promise.all([read(LOCAL), read(REMOTE)]).then(([local, remote]) => {
    const links = new Map(Object.entries(local));
    // Le registre du wiki l'emporte, entrée par entrée, s'il est bien formé
    for (const [id, entry] of Object.entries(remote)) {
      if (entry && typeof entry.page === 'string' && PAGE.test(entry.page)) links.set(id, entry);
    }
    return {
      /** Adresse de la page, ou null si l'identifiant est inconnu. */
      url(id) {
        const entry = links.get(id);
        if (!entry || !PAGE.test(entry.page)) return null;
        const path = entry.page.split('/').map(encodeURIComponent).join('/');
        const anchor = entry.ancre ? '#' + encodeURIComponent(entry.ancre) : '';
        return `https://github.com/${REPO}/blob/main/${path}${anchor}`;
      }
    };
  });
})();
