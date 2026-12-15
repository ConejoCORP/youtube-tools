'use strict';

/**
 * YouTube Tools — reglages partages et remise des donnees.
 *
 * Charge avant les autres scripts de contenu, ce module leur expose
 * `window.__yttools` : les reglages (avec suivi des changements en direct) et
 * une fonction `deliver()` unique.
 *
 * Les deux boutons — transcription et export des videos — passent par cette
 * meme fonction : le reglage « enregistrer un fichier » vaut donc forcement
 * pour les deux, sans risque qu'ils divergent un jour.
 */

(() => {
  if (window.__yttools) return;

  const KEY = 'yttoolsSettings';
  const OLD_KEY = 'thumbviewSettings';   // avant le renommage en YouTube Tools
  const DEFAULTS = {
    transcriptButton: true,   // afficher le bouton de transcription
    videosButton: true,       // afficher le bouton d'export des videos
    saveAsFile: false,        // false = presse-papiers, true = telechargement
    rankBadge: true,          // afficher le classement sur 10 (seule fonction qui interroge YouTube)
    captureButton: true,      // bouton capture d'ecran dans le lecteur
    hideRevenue: false,       // Studio : flouter les montants
    viewsTrend: true,         // Studio : fleches de tendance a cote des vues (page Contenu)
    retentionZoom: true,      // Studio : zoom a la molette dans le graphique de retention
    studioTop10: true,        // Studio : classement sur 10, onglets Videos / Shorts (interroge YouTube)
    watchTime: true,          // heure exacte de mise en ligne apres la date, sous la video
    playlistSearch: true,     // champ de recherche en haut d une playlist
    publishTime: true,        // Studio : heure exacte de publication au survol d une date (Contenu)
    videoTags: true,          // panneau des tags de la video, colonne de droite
    shortsRelated: true       // Studio : video similaire de plusieurs Shorts (seule fonction avec la session)
  };

  let current = { ...DEFAULTS };
  const listeners = new Set();

  const settings = {
    get: () => current,
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    // Resolu quand les reglages stockes sont lus : les boutons attendent ce
    // signal pour ne pas apparaitre une fraction de seconde avant d'etre
    // masques par un reglage.
    ready: Promise.resolve(current)
  };

  try {
    settings.ready = chrome.storage.local.get([KEY, OLD_KEY])
      .then((stored) => {
        // Le popup migre l'ancienne cle ; tant qu'il n'a pas ete ouvert, on la
        // lit quand meme pour ne pas revenir aux valeurs par defaut.
        const brut = (stored && (stored[KEY] || stored[OLD_KEY])) || {};
        current = { ...DEFAULTS, ...brut };
        return current;
      })
      .catch(() => current);

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes[KEY]) return;
      current = { ...DEFAULTS, ...(changes[KEY].newValue || {}) };
      for (const fn of listeners) {
        try { fn(current); } catch { /* un abonne casse n'en penalise pas d'autres */ }
      }
    });
  } catch { /* contexte d'extension indisponible : on garde les valeurs par defaut */ }

  /* ------------------------------------------------- reconnaissance de texte */

  /**
   * YouTube n'etiquette pas ses metadonnees : on les reconnait a ce qu'elles
   * *disent*. Ces motifs servent aussi bien a l'export des videos d'une page
   * qu'aux metadonnees d'une transcription — une seule definition, donc aucun
   * risque qu'elles divergent.
   */
  const RE = {
    // « 379 k vues », « 124 vues », mais aussi « 1,2 M de vues » : au-dela du
    // million, le francais intercale un « de ». Suffixes longs avant les courts,
    // sinon « Md » serait lu comme « M ».
    views: /\d[\d\s\u00a0\u202f.,]*\s*(?:mrd|md|k|m|b)?\s*(?:de\s+)?(?:vues?|views?|visualizzazioni|aufrufe)/i,
    date: /il y a |\bago\b|hier|aujourd|diffus|streamed|premiere|en direct|\blive\b/i,
    duration: /^\d{1,3}(?::[0-5]\d){1,2}$/,
    // Les cartes compactes ecrivent les vues sans le mot : « 1 M », « 272 k ».
    bareCount: /^\d[\d\s.,]*\s*(?:mrd|md|k|m|b)?$/i,
    multiplier: /^\d+(?:[.,]\d+)?\s*x$/i
  };

  /**
   * « 379 k vues » -> 379000, « 1,2 M de vues » -> 1200000, « 12 345 vues » -> 12345.
   * Gere la virgule decimale francaise comme le point anglais.
   */
  function parseCount(text) {
    const m = String(text).match(/(\d[\d\s\u00a0\u202f.,]*)\s*(mrd|md|k|m|b)?/i);
    if (!m) return '';

    let num = m[1].replace(/[\s\u00a0\u202f]/g, '').replace(/[.,]$/, '');
    if (num.includes(',') && num.includes('.')) {
      num = num.replace(/\./g, '').replace(',', '.');          // 1.234,5
    } else if (/^\d+,\d{1,2}$/.test(num)) {
      num = num.replace(',', '.');                             // 1,2
    } else {
      num = num.replace(/,/g, '');                             // 1,234
    }

    const value = parseFloat(num);
    if (!Number.isFinite(value)) return '';
    const mult = { k: 1e3, m: 1e6, md: 1e9, mrd: 1e9, b: 1e9 }[(m[2] || '').toLowerCase()] || 1;
    return Math.round(value * mult);
  }

  /**
   * « 22:00 » -> 1320, « 1:00:44 » -> 3644.
   *
   * Une duree en texte ne se trie pas et ne se calcule pas : sans cette colonne
   * en secondes, impossible de comparer des densites (mots par minute, paliers
   * par minute) entre videos.
   */
  function parseDuration(text) {
    const t = String(text).trim();
    if (!RE.duration.test(t)) return '';
    return t.split(':').reduce((acc, p) => acc * 60 + Number(p), 0);
  }

  /* ------------------------------------------------------------- remise */

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch { /* plus d'activation utilisateur : on tente l'ancienne methode */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }

  /** Le BOM evite qu'Excel massacre les accents a l'ouverture du fichier. */
  function downloadText(text, filename) {
    return downloadBlob(new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' }), filename);
  }

  function downloadBlob(blob, filename) {
    try {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * La copie a TOUJOURS lieu ; le fichier s'ajoute par-dessus si le reglage le
   * demande. Une page web ne peut pas deposer un vrai fichier dans le
   * presse-papiers — seulement du texte : le telechargement est donc le seul
   * moyen d'obtenir un .csv a joindre quelque part.
   *
   * Renvoie { ok, copied, file } pour que le bouton dise ce qui s'est passe.
   */
  async function deliver(text, filename) {
    const copied = await copyText(text);
    const file = current.saveAsFile ? downloadText(text, filename) : false;
    return { ok: copied || file, copied, file };
  }

  /* ------------------------------------------------- colonne de droite */

  /** L'enfant direct de `parent` qui contient `el` (ou null). */
  function childContaining(parent, el) {
    let n = el;
    while (n && n.parentElement && n.parentElement !== parent) n = n.parentElement;
    return n && n.parentElement === parent ? n : null;
  }

  /**
   * Le bloc des videos suggerees, tel qu'il est ENFANT DIRECT de la colonne.
   *
   * Sur la vraie page, ytd-watch-next-secondary-results-renderer n'est pas un
   * enfant direct de #secondary-inner : il vit dans #related. Ne chercher que
   * parmi les enfants directs ne le trouvait donc jamais, et le panneau de
   * classement retombait en tete de colonne — la ou le resume veut aussi etre.
   */
  function suggestionsBlock(col) {
    if (!col) return null;
    // La rangee de filtres (« Tout », « De la serie »…) coiffe les suggestions :
    // si elle est un bloc a part, c'est AVANT elle qu'il faut se poser, sinon
    // on la separerait de la liste qu'elle filtre.
    const candidats = Array.from(col.querySelectorAll('ytd-feed-filter-chip-bar-renderer'))
      .filter((n) => !n.closest('ytd-engagement-panel-section-list-renderer'));
    const liste = col.querySelector('ytd-watch-next-secondary-results-renderer, #related');
    if (liste) candidats.push(liste);
    if (!candidats.length) return null;
    // Le premier dans l'ordre de la page (4 = DOCUMENT_POSITION_FOLLOWING).
    candidats.sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1));
    return childContaining(col, candidats[0]);
  }

  /**
   * Deplace un element, sans jamais entrer dans une bataille de position.
   *
   * Deux scripts qui veulent chacun la meme place (deux panneaux en tete de
   * colonne, ou vidIQ qui remet le sien) se repoussent a chaque passage : la
   * colonne scintille. Au-dela de 4 deplacements en 4 s, on cede la place.
   */
  function moveGently(el, deplacer) {
    const now = Date.now();
    const recents = (el.__yttoolsMoves || []).filter((t) => now - t < 4000);
    if (recents.length >= 4) { el.__yttoolsMoves = recents; return false; }
    recents.push(now);
    el.__yttoolsMoves = recents;
    deplacer();
    return true;
  }

  // Videos pour lesquelles le classement sur 10 est masque : celles dont on a
  // demande un resume. Masquer ne vaut que pour CETTE video ; les suivantes
  // retrouvent leur classement.
  const rankHidden = new Set();

  /* ------------------------------------------------------------------ theme */

  /** « rgb(15, 15, 15) » -> true : la couleur est-elle sombre ? */
  function couleurSombre(css) {
    const n = String(css || '').match(/[\d.]+/g);
    if (!n || n.length < 3) return null;
    if (n.length > 3 && Number(n[3]) < 0.5) return null;      // quasi transparent
    // Luminance perceptuelle : l'oeil ne pondere pas les canaux egalement.
    return (0.299 * Number(n[0]) + 0.587 * Number(n[1]) + 0.114 * Number(n[2])) < 128;
  }

  /**
   * YouTube est-il en theme sombre, derriere cet element ?
   *
   * On MESURE le fond plutot que de se fier a un indice. Les jetons
   * --yt-spec-* ne sont pas toujours definis : leur repli, ecrit pour le theme
   * clair, rendait le bouton noir sur fond noir. Et l'attribut `dark` de
   * YouTube n'est pas garanti dans le temps.
   *
   * On remonte donc jusqu'au premier ancetre au fond opaque. Si tout est
   * transparent, on retombe sur l'indice de YouTube, puis sur celui du systeme.
   */
  function isDark(depuis) {
    let el = depuis || document.body;
    for (let i = 0; i < 12 && el; i++) {
      const sombre = couleurSombre(getComputedStyle(el).backgroundColor);
      if (sombre !== null) return sombre;
      el = el.parentElement;
    }

    const racine = document.documentElement;
    if (racine.hasAttribute('dark') || racine.getAttribute('data-theme') === 'dark') return true;
    try {
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return false;
    }
  }

  /** Pose data-theme sur le bouton ; la feuille de style fait le reste. */
  function applyTheme(el) {
    const voulu = isDark(el.parentElement) ? 'dark' : 'light';
    if (el.dataset.theme !== voulu) el.dataset.theme = voulu;
  }

  /* ----------------------------------------------- la page video affichee */

  const PAGES_VIDEO = 'ytd-watch-flexy, ytd-watch-grid';

  /**
   * La page video AFFICHEE, ou null.
   *
   * YouTube garde dans le document les pages deja visitees (accueil, recherche,
   * chaine...), cachees, et y prepare d'avance une page video, cachee elle
   * aussi, placee APRES elles. Chercher dans tout le document tombe donc
   * d'abord sur l'ancienne page : au premier clic d'un onglet, le bouton de
   * transcription se posait dans un resultat de recherche devenu invisible.
   */
  function pageVideo() {
    return Array.from(document.querySelectorAll(PAGES_VIDEO)).find((p) => !p.closest('[hidden]')) || null;
  }

  /**
   * Ou chercher les elements d'une video : la page affichee. null tant qu'elle
   * est cachee ; le document entier si YouTube n'a plus de telle page.
   */
  function racineVideo() {
    return pageVideo() || (document.querySelector(PAGES_VIDEO) ? null : document);
  }

  /** Le premier element de la page affichee ; a defaut, du document. */
  function chercher(sel) {
    const page = pageVideo();
    return (page && page.querySelector(sel)) || document.querySelector(sel);
  }

  /**
   * Id de la video regardee, '' ailleurs. /watch?v=..., mais aussi /live/... :
   * sur un lien de direct (ou sa rediffusion), YouTube garde cette adresse.
   */
  function videoId() {
    if (location.pathname === '/watch') return new URLSearchParams(location.search).get('v') || '';
    const m = location.pathname.match(/^\/live\/([\w-]{6,})/);
    return m ? m[1] : '';
  }

  const isWatchPage = () => !!videoId();

  /**
   * La colonne ou poser un panneau a cote de la video, ou null.
   *
   * Dans une fenetre etroite (moins de 1000 px environ, donc aussi une fenetre
   * sur la moitie de l'ecran), YouTube passe a une seule colonne : #secondary
   * n'est plus affiche, et les suggestions (#related) sont deplacees sous la
   * video. On suit les suggestions : un panneau reste dans #secondary-inner
   * existait, mais ne se voyait pas.
   */
  function colonneVideo() {
    const page = racineVideo();
    if (!page) return null;
    const droite = page.querySelector('#secondary-inner') || page.querySelector('#secondary');
    const bloc = page.querySelector('#related') || page.querySelector('ytd-watch-next-secondary-results-renderer');
    return bloc && (!droite || !droite.contains(bloc)) ? bloc.parentElement : droite;
  }

  /* ----------------------------------------------------- duree de la video */

  /** Une publicite passe-t-elle ? Le lecteur donne alors SA duree et SON temps. */
  const pubEnCours = () => !!document.querySelector('#movie_player.ad-showing, #movie_player.ad-interrupting');

  /**
   * Duree de la video en secondes, telle que YouTube la declare (publiee par
   * rank-bridge.js) : une publicite n'y change rien. null si elle est inconnue
   * (direct, page pas encore prete, autre video).
   */
  function dureeVideo(id = videoId()) {
    let src = null;
    try { src = JSON.parse(document.documentElement.getAttribute('data-yttools-rank-src') || 'null'); } catch { src = null; }
    const s = src && src.id === id ? Number(src.duree) : 0;
    return s > 0 ? s : null;
  }

  /** 15550 -> « 4:19:10 », comme le lecteur. */
  function formatDuree(sec) {
    const s = Math.max(0, Math.round(sec));
    const p2 = (n) => String(n).padStart(2, '0');
    return s >= 3600
      ? Math.floor(s / 3600) + ':' + p2(Math.floor((s % 3600) / 60)) + ':' + p2(s % 60)
      : Math.floor(s / 60) + ':' + p2(s % 60);
  }

  /** Dans une page que YouTube garde, cachee ? */
  const dansPageCachee = (el) => !!el.closest('ytd-page-manager > [hidden]');

  /* --------------------------------------------- maintien d'un bouton pose */

  /**
   * Garde un bouton en place dans une page qui se reconstruit sans arret.
   *
   * Deux garde-fous, chacun bouchant le trou de l'autre :
   *
   *  - un throttle a bord de FUITE. La version precedente ignorait toute
   *    mutation survenue dans les 600 ms suivant une verification aboutie. Si
   *    YouTube reconstruisait la rangee d'actions pile dans cette fenetre et que
   *    la page se taisait ensuite, plus aucune verification ne se declenchait :
   *    le bouton restait absent jusqu'a la navigation suivante. On regroupe donc
   *    les mutations sans jamais perdre la derniere.
   *
   *  - une relance espacee tant que le bouton est attendu mais absent, pour ne
   *    dependre d'aucune mutation future : la rangee peut arriver dans une page
   *    devenue silencieuse.
   *
   * Etre dans le document ne suffit pas : un bouton reste dans une page cachee
   * existe, mais personne ne le voit. On le retire et on le repose. `enPlace`
   * (facultatif) dit si l'endroit est toujours le bon.
   *
   * Enfin, un filet : une page qui passe de cachee a affichee ne change qu'un
   * attribut, que l'observateur ne voit pas. On reverifie donc de loin en loin,
   * et au retour sur l'onglet.
   */
  function keepMounted({ id, wanted, place, refresh, enPlace }) {
    let timer = null;
    let essais = 0;
    let enAttente = false;
    let dernier = 0;

    const vivant = () => {
      const el = document.getElementById(id);
      return el && el.isConnected ? el : null;
    };

    const bienPose = (el) => !dansPageCachee(el) && (!enPlace || enPlace(el));

    function planifie(delai = 200) {
      clearTimeout(timer);
      timer = setTimeout(tick, delai);
    }

    function tick() {
      let el = vivant();

      if (!wanted()) { if (el) el.remove(); essais = 0; return; }
      if (el && !bienPose(el)) { el.remove(); el = null; }
      if (el) { if (refresh) refresh(el); essais = 0; return; }

      try { place(); } catch { /* la rangee n'est pas encore prete */ }

      // Le bouton doit etre dans le DOM pour que son theme soit mesurable : on
      // le rafraichit des la pose, sinon il clignoterait aux couleurs du theme
      // clair jusqu'au passage suivant.
      let pose = vivant();
      if (pose && dansPageCachee(pose)) { pose.remove(); pose = null; }
      if (pose) { if (refresh) refresh(pose); essais = 0; return; }
      if (essais < 40) {
        essais++;
        planifie(Math.min(2000, 150 + essais * 100));
      }
    }

    function relance(delai) { essais = 0; planifie(delai); }

    window.addEventListener('yt-navigate-finish', () => relance(400));
    window.addEventListener('yt-page-data-updated', () => relance(400));
    window.addEventListener('pageshow', () => relance(0));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) relance(0); });
    settings.onChange(() => relance(0));

    // Filet de securite : un changement d'attribut seul (panneau d'un Short
    // ferme, visibility HIDDEN) ne declenche pas l'observateur ci-dessous.
    settings.ready.then(() => setInterval(() => {
      if (document.hidden) return;
      const el = vivant();
      if (!wanted()) { if (el) el.remove(); return; }
      if (!el || !bienPose(el)) tick();
    }, 1500));

    new MutationObserver(() => {
      if (enAttente) return;
      enAttente = true;
      setTimeout(() => {
        enAttente = false;
        dernier = Date.now();
        tick();
      }, Math.max(0, 400 - (Date.now() - dernier)));
    }).observe(document.documentElement, { childList: true, subtree: true });

    // On attend les reglages : sans ca, un bouton desactive apparaitrait une
    // fraction de seconde avant d'etre retire.
    settings.ready.then(() => relance(600));
  }

  /** Morceau de nom de fichier sur : sans accents, sans espaces, borne. */
  function slug(value, fallback) {
    const out = String(value || '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
      .slice(0, 48);
    return out || fallback;
  }

  function stamp() {
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  }

  window.__yttools = { settings, deliver, copyText, downloadText, downloadBlob, keepMounted, applyTheme, isDark, childContaining, suggestionsBlock, moveGently, rankHidden,
    pageVideo, racineVideo, chercher, videoId, isWatchPage, colonneVideo,
    pubEnCours, dureeVideo, formatDuree,
    RE, parseCount, parseDuration, slug, stamp };
})();
