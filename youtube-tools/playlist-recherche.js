'use strict';

/**
 * YouTube Tools — recherche et tri en haut d'une playlist.
 *
 * Recherche : filtre les videos par titre et par chaine, sans tenir compte des
 * accents ni des majuscules ; plusieurs mots doivent tous etre presents.
 *
 * Tri : plus recentes, plus vues, plus longues, titre… avec ce que la page
 * affiche deja (vues, « il y a 3 semaines », duree). Aucune requete de notre
 * part. Seul l'AFFICHAGE change : les videos sont rangees avec la propriete
 * CSS `order`, sans toucher a la liste de YouTube, et « Tout lire » garde
 * l'ordre de la playlist. Les dates sont celles qu'affiche YouTube : deux
 * videos « il y a 2 ans » gardent entre elles l'ordre de la playlist.
 *
 * YouTube ne charge une longue playlist que par lots de 100, au fil du
 * defilement. Pendant une recherche ou un tri, on place son repere de
 * chargement (la « continuation ») dans l'ecran, invisible : c'est YouTube
 * lui-meme qui charge les lots suivants, comme si on defilait jusqu'en bas.
 * Idee reprise de SQUIDUU. Le tri choisi ne vaut que pour la playlist
 * affichee : le retenir ferait charger en entier chaque playlist ouverte.
 *
 * Trois mises en page coexistent chez YouTube (releves de novembre et
 * decembre 2026) :
 *   - l'ancienne : ytd-playlist-video-list-renderer > ytd-playlist-video-renderer ;
 *   - la nouvelle : yt-item-section-renderer > #contents > div > yt-lockup-view-model ;
 *   - une playlist de Shorts : ytd-rich-grid-renderer > #contents >
 *     ytd-rich-item-renderer > … ytm-shorts-lockup-view-model (vues seulement).
 */

(() => {
  if (window.__yttoolsPlaylist) return;
  const TV = window.__yttools;
  if (!TV) return;

  const racine = document.documentElement;
  const ID = 'yttools-pl-recherche';
  const MENU_ID = 'yttools-pl-menu';
  const CHARGE = 'yttools-pl-tout-charger';
  const CACHE = 'yttools-pl-cache';
  const TRIE = 'yttools-pl-trie';            // sur la liste : un tri est applique
  const COLONNE = 'yttools-pl-trie-colonne'; // sur la liste : mise en colonne flexible, pour que `order` agisse
  const ITEMS = 'ytd-playlist-video-renderer, yt-lockup-view-model, ytm-shorts-lockup-view-model';
  const SUITE = 'ytd-continuation-item-renderer, yt-continuation-item-view-model';
  // Icones de Material Design (licence Apache 2.0).
  const ICONES = {
    loupe: 'M20.87 20.17l-5.59-5.59A6.96 6.96 0 0017 10a7 7 0 10-7 7c1.75 0 3.35-.65 4.58-1.71l5.59 5.59.7-.71ZM10 16a6 6 0 110-12 6 6 0 010 12Z',
    effacer: 'm12.71 12 8.15 8.15-.71.71L12 12.71l-8.15 8.15-.71-.71L11.29 12 3.15 3.85l.71-.71L12 11.29l8.15-8.15.71.71L12.71 12z',
    trier: 'M3 18h6v-2H3v2zM3 6v2h18V6H3zm0 7h12v-2H3v2z',
    chevron: 'M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6z',
    coche: 'M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z'
  };

  /**
   * Les tris proposes. `cle` : ce qu'on compare ; `sens` : 1 croissant, -1
   * decroissant. Les videos sans cette donnee (video privee, direct, Short
   * sans date) vont a la fin, dans l'ordre de la playlist.
   */
  const TRIS = [
    { id: 'playlist', nom: 'Ordre de la playlist' },
    { id: 'recentes', nom: 'Plus récentes', cle: 'age', sens: 1 },
    { id: 'anciennes', nom: 'Plus anciennes', cle: 'age', sens: -1 },
    { id: 'vues', nom: 'Plus vues', cle: 'vues', sens: -1 },
    { id: 'moins-vues', nom: 'Moins vues', cle: 'vues', sens: 1 },
    { id: 'longues', nom: 'Plus longues', cle: 'duree', sens: -1 },
    { id: 'courtes', nom: 'Plus courtes', cle: 'duree', sens: 1 },
    { id: 'titre', nom: 'Titre (A → Z)', cle: 'titre', sens: 1 },
    { id: 'chaine', nom: 'Chaîne (A → Z)', cle: 'chaine', sens: 1 }
  ];

  let mots = [];
  let tri = 'playlist';

  const actif = () => TV.settings.get().playlistSearch !== false;
  const triActuel = () => TRIS.find((t) => t.id === tri) || TRIS[0];
  const clean = (s) => String(s || '').replace(/[\s  ]+/g, ' ').trim();

  /** « Évènement  Été » -> « evenement ete » */
  const normaliser = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[\s  ]+/g, ' ').trim();

  /** Tous les mots cherches sont-ils dans le texte ? */
  const correspond = (texte, cherche) => cherche.every((m) => texte.includes(m));

  /**
   * La liste des videos de la playlist affichee :
   *   liste   : ou poser le champ, en tete, s'il n'y a pas d'ancre ;
   *   ancre   : ou poser le champ (juste avant elle) ;
   *   contenu : l'element dont chaque enfant porte une video.
   */
  function zone() {
    if (location.pathname !== '/playlist') return null;
    const page = document.querySelector('ytd-browse[page-subtype="playlist"]:not([hidden])') || document;
    const ancienne = page.querySelector('ytd-playlist-video-list-renderer');
    if (ancienne) {
      const entete = ancienne.closest('ytd-item-section-renderer')?.querySelector(':scope > #header');
      return { liste: ancienne, ancre: entete && entete.childElementCount ? entete : null,
        contenu: ancienne.querySelector('#contents') || ancienne };
    }
    for (const section of page.querySelectorAll('yt-item-section-renderer')) {
      const contenu = section.querySelector(':scope > #contents');
      if (!contenu || !contenu.querySelector('yt-lockup-view-model')) continue;
      const entete = section.querySelector(':scope > #header');
      return { liste: contenu, ancre: entete && entete.childElementCount ? entete : contenu, contenu };
    }
    for (const grille of page.querySelectorAll('ytd-rich-grid-renderer')) {
      const contenu = grille.querySelector(':scope > #contents');
      if (!contenu || !contenu.querySelector('ytm-shorts-lockup-view-model, yt-lockup-view-model')) continue;
      const entete = grille.querySelector(':scope > #header');
      return { liste: grille, ancre: entete && entete.childElementCount ? entete : contenu, contenu };
    }
    return null;
  }

  const titreDe = (v) => v.querySelector('#video-title, .ytLockupMetadataViewModelTitle, h3');
  const chaineDe = (v) => v.querySelector('ytd-channel-name, yt-content-metadata-view-model .ytContentMetadataViewModelMetadataRow');

  /**
   * Le texte d'un element, morceaux separes par une espace : une collab
   * s'ecrit « <a>Chaine A</a><span>et Chaine B</span> », et textContent donnait
   * « Chaine Aet Chaine B ».
   */
  function texteDe(el) {
    if (!el) return '';
    const morceaux = [];
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) morceaux.push(n.nodeValue);
    return clean(morceaux.join(' '));
  }

  /** Titre et chaine d'une video, dans les trois mises en page. */
  function texteVideo(v) {
    const titre = titreDe(v);
    return normaliser(`${(titre && titre.textContent) || ''} ${texteDe(chaineDe(v))}`);
  }

  /** Ce qu'il faut masquer ou ranger : l'enfant direct du contenu qui porte la video. */
  function bloc(v, contenu) {
    let n = v;
    while (n.parentElement && n.parentElement !== contenu) n = n.parentElement;
    return n.parentElement === contenu ? n : v;
  }

  /* ------------------------------------------------- ce qu'affiche une video */

  // Heures par unite. « il y a 3 j », « il y a 1 m. » (mois), « il y a 2 a » :
  // les formes courtes de la nouvelle mise en page ; son aria-label donne la
  // forme longue, lue d'abord.
  const HEURES = { s: 1 / 3600, min: 1 / 60, h: 1, j: 24, sem: 168, mois: 730, an: 8766 };
  const UNITES = [
    [/^(secondes?|s|seconds?|secs?)$/, 's'], [/^(minutes?|min|mins?)$/, 'min'], [/^(heures?|h|hours?|hrs?)$/, 'h'],
    [/^(jours?|j|days?|d)$/, 'j'], [/^(semaines?|sem|weeks?|wks?|w)$/, 'sem'], [/^(mois|m|months?|mos?)$/, 'mois'],
    [/^(ans?|annees?|a|years?|yrs?|y)$/, 'an']
  ];

  /** « il y a 3 semaines », « Diffusé il y a 2 j », « 3 days ago » -> heures, ou null. */
  function ageHeures(texte) {
    const t = normaliser(texte).replace(/\./g, ' ');
    const m = t.match(/il y a (\d+) ?([a-z]+)/) || t.match(/(\d+) ?([a-z]+) ago\b/);
    if (!m) return null;
    const u = UNITES.find(([re]) => re.test(m[2]));
    return u ? Number(m[1]) * HEURES[u[1]] : null;
  }

  /** « 1 heure, 45 minutes et 27 secondes » (fin d'un aria-label) -> 6327, ou null. */
  function dureeEnMots(texte) {
    const t = normaliser(texte);
    const n = (re) => { const m = t.match(re); return m ? Number(m[1]) : 0; };
    const s = n(/(\d+) ?(?:heures?|hours?)\b/) * 3600 + n(/(\d+) ?minutes?\b/) * 60 + n(/(\d+) ?(?:secondes?|seconds?)\b/);
    return s > 0 ? s : null;
  }

  // Les morceaux de la ligne « 804 k vues • il y a 3 jours », selon la mise en page.
  const MORCEAUX = '#video-info > span, #video-info span.style-scope, .ytContentMetadataViewModelMetadataText, .shortsLockupViewModelHostMetadataSubheadPartText';
  const BADGES = 'ytd-thumbnail-overlay-time-status-renderer, badge-shape, yt-thumbnail-badge-view-model, yt-thumbnail-overlay-badge-view-model';
  const DUREE = /^\d{1,3}(?::[0-5]\d){1,2}$/;
  const VUES_MOT = /\b(vues?|views?)\b/i;
  const AUCUNE_VUE = /^(aucune vue|no views?)$/i;

  /**
   * Ce qu'on sait d'une video pour la trier : { titre, chaine, vues, age, duree }
   * (null quand la page ne le dit pas).
   */
  function lireVideo(v) {
    const t = titreDe(v);
    const titre = clean(t && (t.getAttribute('title') || t.textContent));
    const chaine = texteDe(v.querySelector('ytd-channel-name') || chaineDe(v));

    let vues = null;
    let age = null;
    for (const m of v.querySelectorAll(MORCEAUX)) {
      const texte = clean(m.textContent);
      const dit = clean(m.getAttribute('aria-label'));
      if (vues === null) {
        if (AUCUNE_VUE.test(texte) || AUCUNE_VUE.test(dit)) vues = 0;
        // « 804 k » s'ecrit en toutes lettres dans l'aria-label (« 804 mille vues ») :
        // le nombre se lit dans le texte, le mot « vues » dans l'un ou l'autre.
        else if (TV.RE.views.test(texte) || (VUES_MOT.test(dit) && TV.RE.bareCount.test(texte))) {
          const n = TV.parseCount(texte);
          if (n !== '') vues = n;
        }
      }
      if (age === null) age = ageHeures(dit) ?? ageHeures(texte);
    }

    let duree = null;
    for (const b of v.querySelectorAll(BADGES)) {
      const texte = clean(b.textContent);
      if (DUREE.test(texte)) { duree = TV.parseDuration(texte); break; }
    }
    if (duree === null && t) {
      // Pas de badge (un Short dans la liste) : l'aria-label du titre finit par sa duree.
      const lien = t.matches('a') ? t : t.querySelector('a');
      const dit = clean(lien && lien.getAttribute('aria-label'));
      if (dit && titre && dit.startsWith(titre)) duree = dureeEnMots(dit.slice(titre.length));
    }
    return { titre, chaine, vues, age, duree };
  }

  // Relire une video coute : on garde ce qu'on en a lu, tant que son titre ne change pas.
  const lues = new WeakMap();
  function infos(v) {
    const t = titreDe(v);
    const signe = (t && t.textContent) || '';
    const connu = lues.get(v);
    if (connu && connu.signe === signe) return connu.infos;
    const lu = lireVideo(v);
    lues.set(v, { signe, infos: lu });
    return lu;
  }

  /* ------------------------------------------------------------- interface */

  function icone(nom) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', ICONES[nom]);
    svg.appendChild(p);
    return svg;
  }

  /** Deux pastilles cote a cote : la recherche, puis le tri. */
  function creer() {
    const boite = document.createElement('div');
    boite.id = ID;
    const champ = document.createElement('div');
    champ.className = 'yttools-pl-champ';
    const loupe = document.createElement('span');
    loupe.className = 'yttools-pl-loupe';
    loupe.appendChild(icone('loupe'));
    const input = document.createElement('input');
    input.type = 'search';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.placeholder = 'Rechercher dans la playlist';
    input.setAttribute('aria-label', 'Rechercher dans la playlist');
    const compte = document.createElement('span');
    compte.className = 'yttools-pl-compte';
    compte.setAttribute('aria-live', 'polite');
    const effacer = document.createElement('button');
    effacer.type = 'button';
    effacer.className = 'yttools-pl-effacer';
    effacer.title = 'Effacer la recherche';
    effacer.setAttribute('aria-label', 'Effacer la recherche');
    effacer.hidden = true;
    effacer.appendChild(icone('effacer'));

    const trier = document.createElement('button');
    trier.type = 'button';
    trier.className = 'yttools-pl-tri';
    trier.setAttribute('aria-haspopup', 'menu');
    trier.setAttribute('aria-expanded', 'false');
    const nom = document.createElement('span');
    nom.className = 'yttools-pl-tri-nom';
    trier.append(icone('trier'), nom, icone('chevron'));
    trier.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); basculerMenu(trier); });

    input.addEventListener('input', () => {
      mots = normaliser(input.value).split(' ').filter(Boolean);
      effacer.hidden = !input.value;
      appliquer();
    });
    // Les raccourcis de YouTube (k, j, l, /…) ne doivent pas partir pendant la saisie.
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape' && input.value) { input.value = ''; input.dispatchEvent(new Event('input')); }
    });
    effacer.addEventListener('click', () => { input.value = ''; input.dispatchEvent(new Event('input')); input.focus(); });
    champ.append(loupe, input, compte, effacer);
    boite.append(champ, trier);
    majBoutonTri(boite);
    return boite;
  }

  function majBoutonTri(boite) {
    const b = boite && boite.querySelector('.yttools-pl-tri');
    if (!b) return;
    const t = triActuel();
    const voulu = t.id === 'playlist' ? 'Trier' : t.nom;
    const nom = b.querySelector('.yttools-pl-tri-nom');
    if (nom.textContent !== voulu) nom.textContent = voulu;
    const titre = t.id === 'playlist' ? 'Trier la playlist' : `Trié : ${t.nom.toLowerCase()}`;
    if (b.title !== titre) { b.title = titre; b.setAttribute('aria-label', titre); }
    b.classList.toggle('is-actif', t.id !== 'playlist');
  }

  /* ------------------------------------------------------------- le menu */

  const menuOuvert = () => document.getElementById(MENU_ID);

  function fermerMenu() {
    menuOuvert()?.remove();
    document.querySelectorAll(`#${ID} .yttools-pl-tri[aria-expanded="true"]`).forEach((b) => b.setAttribute('aria-expanded', 'false'));
  }

  function choisirTri(id) {
    if (!TRIS.some((t) => t.id === id)) return;
    tri = id;
    majBoutonTri(document.getElementById(ID));
    appliquer();
  }

  /** Les tris qui ont de quoi trier ici (une playlist de Shorts n'affiche ni date ni duree). */
  function disponibles(z) {
    const vus = { titre: false, chaine: false, vues: false, age: false, duree: false };
    for (const v of z.contenu.querySelectorAll(ITEMS)) {
      const i = infos(v);
      for (const k of Object.keys(vus)) if (!vus[k] && i[k] !== null && i[k] !== '') vus[k] = true;
      if (Object.values(vus).every(Boolean)) break;
    }
    return vus;
  }

  function basculerMenu(bouton) {
    if (menuOuvert()) { fermerMenu(); return; }
    const z = zone();
    if (!z) return;
    const ok = disponibles(z);
    const menu = document.createElement('div');
    menu.id = MENU_ID;
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'Trier la playlist');
    menu.dataset.theme = TV.isDark(bouton.parentElement) ? 'dark' : 'light';

    for (const t of TRIS) {
      const opt = document.createElement('button');
      opt.type = 'button';
      opt.className = 'yttools-pl-option';
      opt.setAttribute('role', 'menuitemradio');
      opt.setAttribute('aria-checked', String(t.id === tri));
      opt.dataset.tri = t.id;
      const coche = document.createElement('span');
      coche.className = 'yttools-pl-coche';
      if (t.id === tri) coche.appendChild(icone('coche'));
      const nom = document.createElement('span');
      nom.textContent = t.nom;
      opt.append(coche, nom);
      if (t.cle && !ok[t.cle]) {
        opt.disabled = true;
        opt.title = 'YouTube n’affiche pas cette information dans cette playlist';
      }
      opt.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); choisirTri(t.id); fermerMenu(); });
      menu.append(opt);
      if (t.id === 'playlist') {
        const hr = document.createElement('div');
        hr.className = 'yttools-pl-trait';
        menu.append(hr);
      }
    }
    const note = document.createElement('p');
    note.className = 'yttools-pl-note';
    note.textContent = 'Dates approchées, telles qu’affichées par YouTube. Seul l’affichage change : « Tout lire » suit l’ordre de la playlist.';
    menu.append(note);
    // Les raccourcis de YouTube (espace, k, j…) ne partent pas depuis le menu.
    menu.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { fermerMenu(); bouton.focus(); }
    });
    document.body.append(menu);

    const r = bouton.getBoundingClientRect();
    const largeur = menu.offsetWidth || 260;
    menu.style.top = `${Math.round(r.bottom + window.scrollY + 6)}px`;
    menu.style.left = `${Math.round(Math.max(8, r.right + window.scrollX - largeur))}px`;
    bouton.setAttribute('aria-expanded', 'true');
    menu.querySelector('[aria-checked="true"]')?.focus({ preventScroll: true });
  }

  document.addEventListener('mousedown', (e) => {
    const m = menuOuvert();
    if (m && !m.contains(e.target) && !(e.target.closest && e.target.closest('.yttools-pl-tri'))) fermerMenu();
  }, true);
  window.addEventListener('resize', fermerMenu);
  window.addEventListener('yt-navigate-start', fermerMenu);

  /* --------------------------------------------------- filtre et tri */

  function toutMontrer() {
    document.querySelectorAll('.' + CACHE).forEach((n) => n.classList.remove(CACHE));
  }

  function sansTri(contenu) {
    if (!contenu) return;
    contenu.classList.remove(TRIE, COLONNE);
    for (const enfant of contenu.children) if (enfant.style && enfant.style.order) enfant.style.removeProperty('order');
  }

  /** Toutes les lignes deja retirees du tri, ou qu'elles soient (autre playlist, page quittee). */
  function retirerTris() {
    document.querySelectorAll('.' + TRIE).forEach(sansTri);
  }

  const comparer = new Intl.Collator('fr', { sensitivity: 'base', numeric: true }).compare;

  /**
   * Range les videos avec `order` : la liste de YouTube ne bouge pas. Une liste
   * en `display: block` ignore `order` : on la passe en colonne flexible le
   * temps du tri. La grille des Shorts est deja flexible, on n'y touche pas.
   */
  function trier(z) {
    const t = triActuel();
    if (!t.cle) { sansTri(z.contenu); return; }
    const c = z.contenu;
    if (!c.classList.contains(COLONNE) && !/flex|grid/.test(getComputedStyle(c).display)) c.classList.add(COLONNE);
    c.classList.add(TRIE);
    const lignes = [];
    const vues = new Set();
    for (const v of c.querySelectorAll(ITEMS)) {
      const b = bloc(v, c);
      if (vues.has(b)) continue;
      vues.add(b);
      lignes.push({ b, k: infos(v)[t.cle], i: lignes.length });
    }
    const vide = (k) => k === null || k === undefined || k === '';
    lignes.sort((a, b) => {
      const va = vide(a.k);
      const vb = vide(b.k);
      if (va !== vb) return va ? 1 : -1;               // sans la donnee : a la fin
      if (!va) {
        const d = typeof a.k === 'string' ? comparer(a.k, b.k) : a.k - b.k;
        if (d) return d * t.sens;
      }
      return a.i - b.i;                                 // a egalite : l'ordre de la playlist
    });
    lignes.forEach((l, rang) => { const o = String(rang); if (l.b.style.order !== o) l.b.style.order = o; });
    // Le reste (repere de chargement…) apres les videos.
    for (const enfant of c.children) if (!vues.has(enfant) && enfant.style && enfant.style.order !== '99999') enfant.style.order = '99999';
  }

  /** Filtre, puis tri, puis le petit texte d'etat. */
  function appliquer() {
    const z = zone();
    const boite = document.getElementById(ID);
    if (!z || !boite) { racine.classList.remove(CHARGE); return; }
    let visibles = 0;
    let total = 0;
    for (const v of z.contenu.querySelectorAll(ITEMS)) {
      const ok = !mots.length || correspond(texteVideo(v), mots);
      bloc(v, z.contenu).classList.toggle(CACHE, !ok);
      total++;
      if (ok) visibles++;
    }
    trier(z);
    const encore = !!z.contenu.querySelector(SUITE);
    const trie = !!triActuel().cle;
    racine.classList.toggle(CHARGE, (mots.length > 0 || trie) && encore);
    const voulu = mots.length
      ? (encore ? 'Chargement de toute la playlist…' : visibles ? `${visibles} vidéo${visibles > 1 ? 's' : ''}` : 'Aucune vidéo ne correspond')
      // Une longue playlist arrive par lots de 100 : le nombre montre que ca avance.
      : (trie && encore ? `Chargement pour le tri… ${total} vidéos` : '');
    const compte = boite.querySelector('.yttools-pl-compte');
    if (compte.textContent !== voulu) compte.textContent = voulu;
  }

  // L'ancien nom : le filtre seul n'existe plus, il est fait avec le tri.
  const filtrer = appliquer;

  function maj() {
    const z = actif() ? zone() : null;
    let boite = document.getElementById(ID);
    if (!z) {
      boite?.remove();
      fermerMenu();
      mots = [];
      tri = 'playlist';
      racine.classList.remove(CHARGE);
      toutMontrer();
      retirerTris();
      return;
    }
    const idListe = new URLSearchParams(location.search).get('list') || '';
    if (boite && boite.dataset.liste !== idListe) {
      // Autre playlist : on repart d'un champ vide, dans l'ordre de la playlist.
      boite.remove();
      boite = null;
      fermerMenu();
      mots = [];
      tri = 'playlist';
      toutMontrer();
      retirerTris();
    }
    if (!boite) { boite = creer(); boite.dataset.liste = idListe; }
    // Deplace (et non recree) : la recherche en cours survit a l'arrivee des boutons de tri.
    const enPlace = z.ancre ? boite.nextElementSibling === z.ancre : boite.parentElement === z.liste && boite === z.liste.firstElementChild;
    if (!enPlace) { if (z.ancre) z.ancre.before(boite); else z.liste.prepend(boite); }
    if (mots.length || triActuel().cle) appliquer();
  }

  let prevu = false;
  new MutationObserver(() => {
    if (prevu) return;
    prevu = true;
    requestAnimationFrame(() => { prevu = false; maj(); });
  }).observe(racine, { childList: true, subtree: true });
  document.addEventListener('yt-navigate-finish', maj);
  TV.settings.onChange(maj);
  TV.settings.ready.then(maj);

  window.__yttoolsPlaylist = { normaliser, correspond, zone, maj, filtrer, appliquer, trier, choisirTri, lireVideo, ageHeures, dureeEnMots, TRIS };
})();
