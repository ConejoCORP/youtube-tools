'use strict';

/**
 * YouTube Tools — resume des commentaires par Gemini.
 *
 * Un bouton « Resumer les commentaires » se pose dans l'en-tete des
 * commentaires, a cote de « Trier par ». Au clic :
 *  1. on fait defiler la page pour que YouTube charge une centaine de
 *     commentaires (il n'en affiche qu'une vingtaine a la fois), puis on revient
 *     exactement ou l'on etait ;
 *  2. on les envoie a Gemini en UNE seule demande ;
 *  3. le resume s'affiche juste sous l'en-tete, au-dessus des commentaires :
 *     une jauge verte et rouge (part des avis positifs et negatifs), puis en
 *     points courts « Ce qui plait », « Ce qui deplait » et « Ce que les gens
 *     demandent ».
 *
 * Reperes lus sur une vraie page de lecture (septembre 2026) :
 *  - un fil : ytd-comment-thread-renderer, son commentaire : ytd-comment-view-model ;
 *  - #author-text, #content-text, #vote-count-middle (likes), #more-replies ;
 *  - #pinned-comment-badge et #creator-heart existent sur TOUS les commentaires,
 *    vides quand ils ne s'appliquent pas : on se fie a leur contenu, jamais a
 *    leur seule presence ;
 *  - la suite se charge quand ytd-continuation-item-renderer entre a l'ecran.
 *
 * Partout ou il y a des commentaires : sous une video, sous une publication
 * de chaine (/post/ID), et dans le panneau des commentaires d'un Short (voir
 * zone() plus bas).
 *
 * L'interface (carte, rendu, envoi a Gemini) est celle du resume de la video :
 * voir TV.ai dans summary.js.
 */

(() => {
  if (window.__yttoolsCommentsLoaded) return;
  window.__yttoolsCommentsLoaded = true;

  const TV = window.__yttools;
  if (!TV || !TV.ai) { console.warn('[YouTube Tools] common.js ou summary.js absent'); return; }

  const GROUPE_ID = 'yttools-comments-groupe';   // le bouton et sa fleche
  const BTN_ID = 'yttools-comments-btn';
  const MENU_ID = 'yttools-cm-menu';
  const CARD_ID = 'yttools-comments-card';

  // Combien de commentaires charger, au choix (fleche a cote du bouton). 100
  // suffit a degager les tendances ; davantage fait charger a YouTube autant de
  // lots de 20, ce qui, fait trop souvent, peut lui faire limiter le compte.
  const QUANTITES = [50, 100, 200, 300, 500];
  const PAR_DEFAUT = 100;
  const CLE_QUANTITE = 'yttoolsCommentsQuantite';
  // Au-dela, on resume ce qu'on a : environ 1 s par lot de 20, avec de la marge.
  const delaiChargement = (cible) => Math.max(20000, cible * 200);
  // Un pave de 3 000 caracteres ne pese pas plus qu'un autre avis ; sur un gros
  // lot, on coupe plus court pour ne pas noyer Gemini.
  const tailleMax = (cible) => (cible >= 300 ? 300 : 500);

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const { videoId } = TV;

  /* ------------------------------------------------- ou sont les commentaires */

  /**
   * L'id de ce dont on lit les commentaires, '' s'il n'y en a pas : une video
   * (/watch, /live/), un Short (/shorts/ID) ou une publication (/post/ID, ou
   * l'ancienne adresse /channel/…/community?lb=ID).
   */
  function idCommentaires() {
    const v = videoId();
    if (v) return v;
    const m = location.pathname.match(/^\/(?:shorts|post)\/([\w-]{6,})/);
    if (m) return m[1];
    return /\/community$/.test(location.pathname) ? (new URLSearchParams(location.search).get('lb') || '') : '';
  }

  /** 'video', 'short' ou 'post' : pour le prompt, et pour savoir si un timecode a un sens. */
  function genre() {
    if (/^\/shorts\//.test(location.pathname)) return 'short';
    if (/^\/post\//.test(location.pathname) || /\/community$/.test(location.pathname)) return 'post';
    return 'video';
  }

  const OUVERT = 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED';

  /**
   * Les commentaires affiches, ou null. Releve de decembre 2026 :
   *  - sous une video ou une publication : ytd-comments, son en-tete
   *    ytd-comments-header-renderer (nombre dans #count, « Trier par ») ; c'est
   *    la page qui defile ;
   *  - un Short : un panneau ouvert a cote du lecteur
   *    (ytd-engagement-panel-section-list-renderer, visibility EXPANDED) qui
   *    contient un ytd-comments. Son target-id disparait des qu'on passe au
   *    Short suivant : on le reconnait a son contenu. Le nombre est dans le
   *    titre du panneau (#contextual-info) ; l'en-tete de ytd-comments y est le
   *    champ « Ajouter un commentaire », pose en bas ; la liste defile DANS le
   *    panneau, pas la page.
   * Un panneau de commentaires ouvert passe avant ceux de la page.
   *
   * Rien dans une page cachee ([hidden]) : YouTube garde les pages deja vues.
   */
  function zone() {
    if (!idCommentaires()) return null;
    for (const p of document.querySelectorAll(`ytd-engagement-panel-section-list-renderer[visibility="${OUVERT}"]`)) {
      const coms = p.querySelector('ytd-comments');
      const tete = p.querySelector('ytd-engagement-panel-title-header-renderer');
      if (!coms || !tete || p.closest('[hidden]')) continue;
      return {
        panneau: true, racine: p, coms, tete,
        liste: coms.querySelector('ytd-item-section-renderer > [id="contents"]') || coms,
        nombre: tete.querySelector('[id="contextual-info"]')
      };
    }
    for (const coms of document.querySelectorAll('ytd-comments')) {
      if (coms.closest('[hidden], ytd-engagement-panel-section-list-renderer')) continue;
      const tete = coms.querySelector('ytd-comments-header-renderer');
      if (!tete) continue;
      return { panneau: false, racine: coms, coms, tete, liste: null, nombre: tete.querySelector('#count') };
    }
    return null;
  }

  /**
   * Ce qui defile pour faire venir la suite : null pour la page, sinon la
   * liste du panneau (le premier parent des commentaires qui defile).
   */
  function defileur(z) {
    if (!z || !z.panneau) return null;
    const premier = z.coms.querySelector('ytd-comment-thread-renderer');
    for (let n = premier && premier.parentElement; n && n !== z.racine; n = n.parentElement) {
      const o = getComputedStyle(n).overflowY;
      if (o === 'auto' || o === 'scroll') return n;
    }
    return z.liste;
  }

  /** Un timecode n'a de sens que sous une video : sous un Short ou un post, il reste du texte. */
  const liens = (t) => (genre() === 'video' ? TV.ai.avecLiens(t).frag : document.createTextNode(t));

  /*
   * Un « dossier » par video, garde en memoire tant que l'onglet reste ouvert :
   * les commentaires lus, le resume de Gemini et chaque question posee ensuite
   * avec sa reponse. C'est ce qui permet de demander a Gemini « c'est qui, et
   * de quoi il parle ? » sans recharger quoi que ce soit.
   *   { id, status: 'collect' | 'loading' | 'ok' | 'error', n, cible, coms,
   *     total, titre, chaine, structure | blocks, error, qr: [] }
   *   qr : [{ q, status: 'loading' | 'ok' | 'error', blocks, error }]
   */
  const cache = new Map();
  let etat = null;                   // le dossier affiche dans le panneau ; null = panneau ferme
  let quantite = PAR_DEFAUT;

  const dossier = () => cache.get(idCommentaires()) || null;
  const occupe = (d) => !!d && (d.status === 'collect' || d.status === 'loading');
  const repond = (d) => !!d && d.status === 'ok' && d.qr.some((x) => x.status === 'loading');

  try {
    chrome.storage.local.get(CLE_QUANTITE).then((s) => {
      const v = Number(s && s[CLE_QUANTITE]);
      if (QUANTITES.includes(v)) { quantite = v; rafraichir(); }
    }).catch(() => {});
  } catch { /* contexte d'extension indisponible : 100 par defaut */ }

  /* ----------------------------------------------------------------- lecture */

  // Seulement ceux affiches : une page vue avant, que YouTube garde cachee, a
  // elle aussi ses commentaires.
  const fils = (z = zone()) => (z ? z.coms.querySelectorAll('ytd-comment-thread-renderer') : []);

  /** Les commentaires charges, dans l'ordre de YouTube (« Les plus populaires »). */
  function lireCommentaires(taille = 500, z = zone()) {
    const out = [];
    const vus = new Set();
    for (const fil of fils(z)) {
      // Le premier commentaire du fil est le principal ; les reponses viennent apres.
      const c = fil.querySelector('ytd-comment-view-model, ytd-comment-renderer');
      if (!c) continue;
      const texte = clean(c.querySelector('#content-text') && c.querySelector('#content-text').textContent);
      if (!texte) continue;
      const auteur = clean(c.querySelector('#author-text') && c.querySelector('#author-text').textContent);
      const cle = auteur + '|' + texte.slice(0, 80);
      if (vus.has(cle)) continue;
      vus.add(cle);

      const likesTxt = clean(c.querySelector('#vote-count-middle') && c.querySelector('#vote-count-middle').textContent);
      const repTxt = clean(fil.querySelector('#more-replies') && fil.querySelector('#more-replies').textContent);
      const epingle = clean(c.querySelector('#pinned-comment-badge') && c.querySelector('#pinned-comment-badge').textContent);
      out.push({
        auteur,
        texte: texte.length > taille ? texte.slice(0, taille) + '…' : texte,
        likes: likesTxt ? (TV.parseCount(likesTxt) || 0) : 0,
        reponses: repTxt ? (TV.parseCount(repTxt) || 0) : 0,
        epingle: !!epingle
      });
    }
    return out;
  }

  function totalAnnonce(z = zone()) {
    const t = z && clean(z.nombre && z.nombre.textContent);
    return t ? TV.parseCount(t) : null;
  }

  /**
   * L'element qui fait charger la suite de la LISTE.
   *
   * La section en contient plusieurs, et une seule est la bonne :
   *  - chaque fil a sa continuation de REPONSES (.replies-continuation),
   *    repliee, sans place a l'ecran ;
   *  - la toute derniere de la page est le GABARIT du chargement initial
   *    ([is-initial-load]), masque une fois les premiers commentaires affiches.
   * L'ancienne version prenait « la derniere de la page » — donc ce gabarit.
   * Faire defiler jusqu'a un element masque ne bouge rien : la page ne
   * defilait pas, et on restait a 20 commentaires.
   */
  function suiteDeLaListe(z = zone()) {
    if (!z) return null;
    const candidates = Array.from(z.coms.querySelectorAll('ytd-continuation-item-renderer'))
      .filter((c) => !c.classList.contains('replies-continuation') && !c.closest('ytd-comment-replies-renderer'));
    const active = candidates.filter((c) => !c.hasAttribute('is-initial-load'));
    return active[active.length - 1] || candidates[candidates.length - 1] || null;
  }

  /**
   * La continuation EN COURS de la liste, ou null quand YouTube n'a plus rien
   * a charger. Le gabarit [is-initial-load] reste dans la page meme quand tout
   * est la : le prendre pour une suite faisait attendre 3 tours de 3 s pour
   * rien sur les petites videos.
   */
  function suiteActive(z = zone()) {
    const s = suiteDeLaListe(z);
    return s && !s.hasAttribute('is-initial-load') ? s : null;
  }

  /** Les reponses annoncees sous les fils charges (« 11 reponses »). */
  function reponsesAnnoncees(z = zone()) {
    let total = 0;
    for (const fil of fils(z)) {
      const t = clean(fil.querySelector('#more-replies') && fil.querySelector('#more-replies').textContent);
      if (t) total += TV.parseCount(t) || 0;
    }
    return total;
  }

  /**
   * Tout est-il deja la ? Le total de l'en-tete compte les reponses (releve
   * sur le vrai YouTube : « 20 commentaires » = 9 fils + 11 reponses) : quand
   * les fils charges et leurs reponses l'atteignent, il n'y a plus rien a
   * charger.
   *
   * Seulement sous 1000 : au-dela, YouTube peut arrondir (« 1,2 k reponses »)
   * et la somme depasserait le total avant la fin. Les petites videos, celles
   * ou l'attente se voyait le plus, sont toutes sous ce seuil.
   */
  function complet(n, z = zone()) {
    const total = totalAnnonce(z);
    return typeof total === 'number' && total > 0 && total < 1000 && n + reponsesAnnoncees(z) >= total;
  }

  /** Attend que de nouveaux fils arrivent, jusqu'a `max` ms. */
  async function attendreDeNouveaux(n, max, continuer = () => true, z = zone()) {
    const fin = Date.now() + max;
    while (Date.now() < fin && continuer()) {
      await sleep(250);
      if (fils(z).length > n) { await sleep(400); return fils(z).length; }   // laisse finir le lot
    }
    return fils(z).length;
  }

  /**
   * Fait charger des commentaires jusqu'a `cible`, puis remet la page ou elle
   * etait. YouTube charge la suite quand la fin de la liste arrive a l'ecran :
   * on y amene le dernier commentaire puis la continuation, et on descend
   * encore d'une demi-page — ce qui marche quel que soit le declencheur exact.
   *
   * Dans le panneau d'un Short, c'est la liste du panneau qu'on fait defiler,
   * directement : un scrollIntoView pourrait aussi faire defiler la pile des
   * Shorts, donc passer au Short suivant.
   *
   * Si tout est deja la, on ne fait rien defiler du tout, et `onDebut` (le
   * voile) n'est jamais appele.
   */
  async function charger(cible, onProgres, continuer = () => true, onDebut = () => {}, z = zone()) {
    const defile = defileur(z);
    const y0 = defile ? defile.scrollTop : window.scrollY;
    const fin = Date.now() + delaiChargement(cible);
    let n = fils(z).length;
    let surPlace = 0;
    let commence = false;
    let voilePose = false;
    const debut = () => { if (!voilePose) { voilePose = true; onDebut(); } };
    // Panneau d'un Short sans repere de chargement : tout est sans doute deja
    // la (le total du titre compte aussi les commentaires supprimes). Un coup
    // d'oeil rapide, sans voile ; il ne vient que si une suite arrive.
    const verifierVite = () => !!defile && !suiteActive(z);
    try {
      while (n < cible && Date.now() < fin && continuer()) {
        if (complet(n, z)) break;
        if (!commence) { commence = true; if (!verifierVite()) debut(); }
        if (defile) {
          defile.scrollTop = defile.scrollHeight;
        } else {
          // On n'exige PAS la continuation pour defiler : YouTube peut ne
          // l'inserer qu'une fois la fin de la liste a l'ecran. Faire descendre
          // la fenetre au-dela du dernier commentaire suffit a declencher la suite.
          const liste = fils(z);
          const dernier = liste[liste.length - 1];
          if (dernier) dernier.scrollIntoView({ block: 'end' });
          const suite = suiteDeLaListe(z);
          if (suite) suite.scrollIntoView({ block: 'end' });
          window.scrollBy(0, Math.round((window.innerHeight || 800) / 2));
        }

        const n2 = await attendreDeNouveaux(n, verifierVite() ? 1200 : 3000, continuer, z);
        if (n2 > n || suiteActive(z)) debut();
        onProgres(n2);
        if (n2 === n) {
          surPlace++;
          // Rien de neuf et plus de continuation en cours : la liste est complete.
          if (surPlace >= 3 || (!suiteActive(z) && surPlace >= 1)) break;
        } else {
          surPlace = 0;
        }
        n = n2;
      }
    } finally {
      if (commence) {
        if (defile) defile.scrollTop = y0;
        else window.scrollTo({ top: y0 });
      }
    }
    return n;
  }

  /* ------------------------------------------------------------------ prompt */

  /**
   * Le Short a l'ecran : ses voisins sont deja dans la page, prets a defiler.
   * Selon les versions de YouTube, il est marque (#carousel-player-slide,
   * [is-active]) ou non : on prend alors celui qui est au milieu de l'ecran.
   */
  function shortAffiche() {
    const page = document.querySelector('ytd-shorts:not([hidden])');
    if (!page) return document;
    const marque = page.querySelector('#carousel-player-slide, ytd-reel-video-renderer[is-active]');
    if (marque) return marque;
    const milieu = (window.innerHeight || 800) / 2;
    for (const r of page.querySelectorAll('ytd-reel-video-renderer')) {
      const b = r.getBoundingClientRect();
      if (b.height && b.top <= milieu && b.bottom >= milieu) return r;
    }
    return page;
  }

  /**
   * Titre et chaine, lus dans la page au moment du resume. Pour un post, son
   * texte tient lieu de titre. A defaut, le titre de l'onglet.
   */
  function infosVideo() {
    const g = genre();
    const texte = (el) => clean(el && el.textContent);
    const onglet = clean(document.title).replace(/\s*[-–]\s*YouTube$/, '');
    if (g === 'short') {
      const actif = shortAffiche();
      return {
        genre: g,
        titre: texte(actif.querySelector('yt-shorts-video-title-view-model h1, yt-shorts-video-title-view-model')) || onglet,
        chaine: texte(actif.querySelector('yt-reel-channel-bar-view-model a, ytd-channel-name a'))
      };
    }
    if (g === 'post') {
      const page = document.querySelector('ytd-browse:not([hidden])') || document;
      const t = texte(page.querySelector('ytd-backstage-post-renderer #content-text, ytd-post-renderer #content-text')) || onglet;
      return {
        genre: g,
        titre: t.length > 300 ? t.slice(0, 300) + '…' : t,
        chaine: texte(page.querySelector('ytd-backstage-post-renderer #author-text, ytd-post-renderer #author-text'))
      };
    }
    const tr = TV.lastTranscript && TV.lastTranscript.id === videoId() ? TV.lastTranscript : null;
    const titre = texte(TV.chercher('ytd-watch-metadata h1')) || (tr && tr.meta && tr.meta.titre) || onglet;
    const chaine = texte(TV.chercher('#owner ytd-channel-name'));
    return { genre: g, titre, chaine };
  }

  // « de cette vidéo », « de ce Short », « de ce post ».
  const DE_CE = { video: 'de cette vidéo YouTube', short: 'de ce Short YouTube', post: 'de ce post YouTube' };
  const D_UN = { video: 'd’une vidéo YouTube', short: 'd’un Short YouTube', post: 'd’un post YouTube (publication d’une chaîne)' };

  /** « [246 likes, 21 réponses] @auteur : texte » : le meme format pour le resume et les questions. */
  function ligneCommentaire(c) {
    const marques = [`${c.likes} like${c.likes > 1 ? 's' : ''}`];
    if (c.reponses) marques.push(`${c.reponses} réponse${c.reponses > 1 ? 's' : ''}`);
    if (c.epingle) marques.push('épinglé');
    return `[${marques.join(', ')}] ${c.auteur} : ${c.texte}`;
  }

  function prompt(coms, total, infos = infosVideo()) {
    const { titre, chaine } = infos;
    const g = DE_CE[infos.genre] ? infos.genre : 'video';
    const lignes = coms.map(ligneCommentaire);

    // Un resume de commentaires se lit en dix secondes : d'abord la part
    // d'avis positifs et negatifs (affichee en jauge verte et rouge), puis ce
    // que dit chaque camp, et ce que le public demande. Des points courts,
    // jamais des paragraphes.
    return [
      `Résume les commentaires ${DE_CE[g]} : ce que pense le public, en points courts.`,
      '',
      titre && (g === 'post' ? `Texte du post : ${titre}` : `Titre : ${titre}`),
      chaine && `Chaîne : ${chaine}`,
      `${coms.length} commentaires parmi les plus populaires${total ? ` (sur ${total} au total)` : ''}. `
        + 'Les likes et réponses sont entre crochets : un commentaire très aimé pèse plus qu’un autre.',
      '',
      'Classe d’abord chaque commentaire : positif (compliment, enthousiasme, remerciement), '
        + 'négatif (critique, reproche, déception) ou neutre (question, blague sans avis, hors sujet).',
      '',
      'Réponds EXACTEMENT dans ce format, sans rien avant ni après. Chaque point fait 12 mots au plus, sans citation :',
      '',
      '## Avis',
      'Positifs : (nombre) %',
      'Négatifs : (nombre) %',
      '(la part des commentaires positifs et négatifs parmi ceux qui donnent un avis : les deux font 100 %)',
      '',
      '## Ce qui plaît',
      '- (ce que disent les avis positifs)',
      '(2 à 4 points, du plus répandu au moins répandu)',
      '',
      '## Ce qui déplaît',
      '- (ce que disent les avis négatifs)',
      '(0 à 3 points ; s’il n’y en a pas, écris seulement « Aucune critique notable. »)',
      '',
      '## Ce que les gens demandent',
      '- (une suite, un sujet, une précision…)',
      '(0 à 3 points ; sinon, écris seulement « Rien de notable. »)',
      '',
      'Commentaires :',
      lignes.join('\n'),
      '',
      'RAPPEL : les deux pourcentages d’abord, puis des points courts et globaux, sans citation. '
        + 'Reste fidèle aux commentaires, n’invente rien. Réponds en français.'
    ].join('\n');
  }

  /** Des blocs de Gemini -> du texte, pour les lui redonner dans une question suivante. */
  function texteDesBlocs(blocks) {
    return (blocks || []).map((b) => (b.type === 'h' ? `## ${b.text}` : b.type === 'li' ? `- ${b.text}` : b.cite ? `> ${b.text}` : b.text)).join('\n');
  }

  /** Le resume deja fait, en texte. */
  function resumeEnTexte(d) {
    const r = d.structure;
    if (!r) return texteDesBlocs(d.blocks);
    const liste = (titre, items) => [titre, ...(items.length ? items.map((t) => `- ${t}`) : ['- Rien de notable.'])].join('\n');
    return [
      r.pos !== null || r.neg !== null ? `Avis : ${r.pos || 0} % positifs, ${r.neg || 0} % négatifs` : '',
      liste('Ce qui plaît :', r.plait),
      liste('Ce qui déplaît :', r.deplait),
      liste('Ce que les gens demandent :', r.demandes)
    ].filter(Boolean).join('\n');
  }

  /**
   * Une question sur les commentaires deja resumes. Gemini ne garde rien d'une
   * demande a l'autre (chaque demande ouvre une conversation neuve) : on lui
   * redonne donc TOUT — les commentaires, son resume et les questions deja
   * posees avec leurs reponses —, puis la nouvelle question, en dernier, la ou
   * elle est le mieux suivie apres un long texte.
   */
  function promptQuestion(d, question) {
    const precedentes = d.qr.filter((x) => x.status === 'ok')
      .map((x) => `Question : ${x.q}\nTa réponse :\n${texteDesBlocs(x.blocks)}`);
    const g = D_UN[d.genre] ? d.genre : 'video';
    return [
      `Voici les commentaires ${D_UN[g]}, le résumé que tu en as fait, puis une question à leur sujet.`,
      '',
      d.titre && (g === 'post' ? `Texte du post : ${d.titre}` : `Titre : ${d.titre}`),
      d.chaine && `Chaîne : ${d.chaine}`,
      '',
      `Commentaires (${d.coms.length} parmi les plus populaires ; likes et réponses entre crochets) :`,
      d.coms.map(ligneCommentaire).join('\n'),
      '',
      'Ton résumé :',
      resumeEnTexte(d),
      '',
      ...(precedentes.length ? ['Questions déjà posées :', precedentes.join('\n\n'), ''] : []),
      `Nouvelle question : ${question}`,
      '',
      // Mise en forme d'une conversation avec Gemini : une phrase qui repond,
      // des points dont le sujet est en gras, et chaque commentaire cite seul
      // sur sa ligne (« > @pseudo : … »), que YouTube Tools affiche comme un
      // vrai commentaire.
      'Réponds en français, comme dans une conversation : d’abord une phrase courte qui répond, puis, si besoin, '
        + 'quelques points courts qui commencent par leur sujet en gras (**Le titre** : …). '
        + 'Appuie-toi uniquement sur les commentaires ci-dessus. Quand ça aide, cite le commentaire : seul sur sa ligne, '
        + 'en citation, avec son auteur et ses mots exacts, comme ceci :',
      '> @pseudo : « ses mots exacts »',
      'Pas de tableau. Si les commentaires ne permettent pas de répondre, dis-le simplement.'
    ].join('\n');
  }

  /* ----------------------------------------------- reponse -> avis */

  const minuscules = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

  // « Positifs : 82 % », « positif 82% », « 82 % de positifs », « 82 % d’avis positifs ».
  const POS = [/positi\w*\s*[:=–-]?\s*(\d{1,3}(?:[.,]\d+)?)\s*%/, /(\d{1,3}(?:[.,]\d+)?)\s*%\s*(?:(?:des|de|d\W)\s*)?(?:avis\s+|commentaires\s+)?positi/];
  const NEG = [/negati\w*\s*[:=–-]?\s*(\d{1,3}(?:[.,]\d+)?)\s*%/, /(\d{1,3}(?:[.,]\d+)?)\s*%\s*(?:(?:des|de|d\W)\s*)?(?:avis\s+|commentaires\s+)?negati/];

  function pourcentage(motifs, texte) {
    const t = minuscules(texte);
    for (const re of motifs) {
      const m = t.match(re);
      if (m) {
        const v = parseFloat(m[1].replace(',', '.'));
        if (Number.isFinite(v) && v >= 0 && v <= 100) return v;
      }
    }
    return null;
  }

  /** Le titre d'une partie -> son role. « Déplaît » avant « plaît » : l'un contient l'autre. */
  function rubrique(titre) {
    const n = TV.ai.norme(titre);
    if (/deplai|negati|critique|reproche|n aime pas|defaut/.test(n)) return 'neg';
    if (/plai|positi|aime|apprecie|points? forts?/.test(n)) return 'pos';
    if (/demand|suggest|souhait|attend|requete|idee/.test(n)) return 'ask';
    if (/avis|ressenti|ratio|sentiment|bilan|tendance/.test(n)) return 'avis';
    return 'autre';
  }

  // « Aucune critique notable. », « Rien de notable. » : une partie vide.
  const estVide = (t) => /^(aucun|aucune|rien|pas de|neant)\b/.test(TV.ai.norme(t));

  /**
   * Les blocs de Gemini -> { pos, neg, plait, deplait, demandes, autres }, ou
   * null si la reponse n'est pas au format attendu (elle est alors affichee
   * telle quelle).
   */
  function structurerAvis(blocks) {
    const r = { pos: null, neg: null, plait: [], deplait: [], demandes: [], autres: [] };
    let partie = '';
    for (const b of blocks || []) {
      const texte = clean(b.text);
      if (!texte) continue;
      // Les pourcentages, ou que Gemini les ait mis (titre, ligne ou puce).
      const p = pourcentage(POS, texte);
      const n = pourcentage(NEG, texte);
      if (p !== null) r.pos = p;
      if (n !== null) r.neg = n;
      if (b.type === 'h') {
        partie = rubrique(texte);
        if (partie === 'autre' && p === null && n === null) r.autres.push(b);
        continue;
      }
      if (p !== null || n !== null) continue;
      if (partie === 'pos') r.plait.push(texte);
      else if (partie === 'neg') r.deplait.push(texte);
      else if (partie === 'ask') r.demandes.push(texte);
      else if (partie !== 'avis') r.autres.push(b);
    }
    if (r.pos !== null && r.neg === null) r.neg = Math.max(0, 100 - r.pos);
    if (r.neg !== null && r.pos === null) r.pos = Math.max(0, 100 - r.neg);
    return r.pos !== null || r.plait.length || r.deplait.length ? r : null;
  }

  /* ------------------------------------------------------- affichage */

  // Pouces de Material Design (licence Apache 2.0).
  const POUCE_HAUT = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M1 21h4V9H1v12zm22-11c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z"/></svg>';
  const POUCE_BAS = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M15 3H6c-.83 0-1.54.5-1.84 1.22l-3.02 7.05c-.09.23-.14.47-.14.73v2c0 1.1.9 2 2 2h6.31l-.95 4.57-.03.32c0 .41.17.79.44 1.06L9.83 23l6.59-6.59c.36-.36.58-.86.58-1.41V5c0-1.1-.9-2-2-2zm4 0v12h4V3h-4z"/></svg>';

  function icone(svg) {
    const s = document.createElement('span');
    s.className = 'yttools-cm-pouce';
    s.innerHTML = svg;                               // constante de ce fichier, jamais une donnee
    return s;
  }

  /** La jauge : part des avis positifs en vert, negatifs en rouge. */
  function jauge(r) {
    const box = document.createElement('div');
    box.className = 'yttools-cm-jauge';
    const somme = (r.pos || 0) + (r.neg || 0);
    if (!(somme > 0)) {
      const p = document.createElement('p');
      p.className = 'yttools-cm-vide';
      p.textContent = 'Pas d’avis tranché : surtout des questions et des blagues.';
      box.append(p);
      return box;
    }
    const pos = Math.round((r.pos || 0) * 100 / somme);
    const neg = 100 - pos;
    box.setAttribute('role', 'img');
    box.setAttribute('aria-label', `${pos} % d’avis positifs, ${neg} % d’avis négatifs`);

    const legende = document.createElement('div');
    legende.className = 'yttools-cm-legende';
    const lp = document.createElement('span');
    lp.className = 'yttools-cm-pos';
    lp.append(icone(POUCE_HAUT), `${pos} % positifs`);
    const ln = document.createElement('span');
    ln.className = 'yttools-cm-neg';
    ln.append(`${neg} % négatifs`, icone(POUCE_BAS));
    legende.append(lp, ln);

    const barre = document.createElement('div');
    barre.className = 'yttools-cm-barre';
    const bp = document.createElement('span');
    bp.className = 'yttools-cm-barre-pos';
    bp.style.width = `${pos}%`;
    const bn = document.createElement('span');
    bn.className = 'yttools-cm-barre-neg';
    bn.style.width = `${neg}%`;
    barre.append(bp, bn);

    box.append(legende, barre);
    return box;
  }

  /** Une partie : titre colore, puis ses points (ou une mention si elle est vide). */
  function partie(cls, titre, items, siVide) {
    const sec = document.createElement('div');
    sec.className = `yttools-cm-bloc ${cls}`;
    const h = document.createElement('h3');
    h.textContent = titre;
    sec.append(h);
    const pleins = items.filter((t) => !estVide(t));
    if (!pleins.length) {
      const p = document.createElement('p');
      p.className = 'yttools-cm-vide';
      p.textContent = items.length ? items[0] : siVide;
      sec.append(p);
      return sec;
    }
    const ul = document.createElement('ul');
    for (const t of pleins) {
      const li = document.createElement('li');
      li.append(liens(t));            // un timecode cite par le public reste un lien
      ul.append(li);
    }
    sec.append(ul);
    return sec;
  }

  function rendreAvis(body, r) {
    if (r.pos !== null || r.neg !== null) body.append(jauge(r));
    body.append(
      partie('is-pos', 'Ce qui plaît', r.plait, 'Rien de notable.'),
      partie('is-neg', 'Ce qui déplaît', r.deplait, 'Aucune critique notable.'),
      partie('is-ask', 'Ce que les gens demandent', r.demandes, 'Rien de notable.')
    );
    if (r.autres.length) TV.ai.renderBlocks(body, r.autres);
  }

  /* ------------------------------------------------------------------ bouton */

  // Chevron et coche de Material Design (licence Apache 2.0).
  const CHEVRON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6z"/></svg>';
  const COCHE = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>';

  /**
   * Le bouton principal, puis une fleche qui ouvre le choix de la quantite.
   * Avant le resume il dit « Resumer 100 commentaires » ; une fois le resume
   * fait, « Demander plus d'infos » : il ouvre le champ de question.
   */
  function buildGroupe(rangee = false) {
    const groupe = document.createElement('span');
    groupe.id = GROUPE_ID;
    groupe.className = 'yttools-cm-groupe' + (rangee ? ' is-rangee' : '');

    const btn = document.createElement('button');
    btn.id = BTN_ID;
    btn.type = 'button';
    btn.className = 'yttools-ai-btn';
    const icon = document.createElement('span');
    icon.className = 'yttools-ai-icon';
    icon.innerHTML = TV.ai.etoile(20);                 // constante, jamais une donnee
    const label = document.createElement('span');
    label.className = 'yttools-ai-label';
    btn.append(icon, label);
    btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); clicPrincipal(); });

    const fleche = document.createElement('button');
    fleche.type = 'button';
    fleche.className = 'yttools-ai-btn yttools-cm-fleche';
    fleche.title = 'Nombre de commentaires à analyser';
    fleche.setAttribute('aria-label', 'Nombre de commentaires à analyser');
    fleche.setAttribute('aria-haspopup', 'menu');
    fleche.setAttribute('aria-expanded', 'false');
    fleche.innerHTML = CHEVRON;                        // constante, jamais une donnee
    fleche.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); basculerMenu(fleche); });

    groupe.append(btn, fleche);
    return groupe;
  }

  function placeButton() {
    const z = zone();
    if (!z) return;
    if (z.panneau) {
      // Panneau d'un Short : une ligne a lui, juste sous la barre de titre (et
      // son trait), avec le libelle complet. La barre de titre (#header) est une
      // rangee de 480 px deja pleine : titre, nombre, tri, fermer.
      const barre = z.tete.querySelector(':scope > [id="header"]');
      if (barre) barre.after(buildGroupe(true));
      else z.tete.append(buildGroupe(true));
      return;
    }
    // A cote de « Trier par », sur la meme ligne que le nombre de commentaires.
    const ou = z.tete.querySelector('#additional-section') || z.tete.querySelector('#title') || z.tete;
    ou.append(buildGroupe());
  }

  /** Le bouton est-il dans l'en-tete des commentaires affiches (et du bon format) ? */
  function boutonEnPlace(groupe) {
    const z = zone();
    return !!z && z.tete.contains(groupe) && groupe.classList.contains('is-rangee') === z.panneau;
  }

  function refreshButton(groupe) {
    const btn = groupe.querySelector('#' + BTN_ID);
    const fleche = groupe.querySelector('.yttools-cm-fleche');
    if (!btn || !fleche) return;
    TV.applyTheme(btn);
    TV.applyTheme(fleche);
    const d = dossier();
    const resume = !!d && d.status === 'ok';
    const enCours = occupe(d) || repond(d);
    const voulu = occupe(d) ? 'Résumé en cours…'
      : repond(d) ? 'Gemini répond…'
      : resume ? 'Demander plus d’infos'
      : `Résumer ${quantite} commentaires`;
    const label = btn.querySelector('.yttools-ai-label');
    if (label.textContent !== voulu) label.textContent = voulu;
    const titre = resume ? 'Poser une question à Gemini sur ces commentaires' : `Résumer ${quantite} commentaires avec Gemini`;
    if (btn.title !== titre) { btn.title = titre; btn.setAttribute('aria-label', titre); }
    if (btn.dataset.state !== (enCours ? 'loading' : 'idle')) btn.dataset.state = enCours ? 'loading' : 'idle';
    btn.disabled = enCours;
    fleche.disabled = occupe(d);
  }

  /* --------------------------------------------- choix de la quantite */

  const menuOuvert = () => document.getElementById(MENU_ID);

  function fermerMenu() {
    const m = menuOuvert();
    if (m) m.remove();
    document.querySelectorAll(`#${GROUPE_ID} .yttools-cm-fleche[aria-expanded="true"]`)
      .forEach((f) => f.setAttribute('aria-expanded', 'false'));
  }

  function choisirQuantite(v) {
    if (!QUANTITES.includes(v)) return;
    quantite = v;
    try { chrome.storage.local.set({ [CLE_QUANTITE]: v }); } catch { /* garde en memoire pour l'onglet */ }
    rafraichir();
  }

  /** Le contenu du menu, refait a chaque choix (coche, libelle de « Refaire »). */
  function remplirMenu(menu) {
    menu.textContent = '';
    const titre = document.createElement('p');
    titre.className = 'yttools-cm-menu-titre';
    titre.textContent = 'Commentaires à analyser';
    menu.append(titre);

    for (const v of QUANTITES) {
      const opt = document.createElement('button');
      opt.type = 'button';
      opt.className = 'yttools-cm-option';
      opt.setAttribute('role', 'menuitemradio');
      opt.setAttribute('aria-checked', String(v === quantite));
      opt.dataset.quantite = String(v);
      const coche = document.createElement('span');
      coche.className = 'yttools-cm-coche';
      if (v === quantite) coche.innerHTML = COCHE;     // constante, jamais une donnee
      const nom = document.createElement('span');
      nom.textContent = `${v} commentaires`;
      opt.append(coche, nom);
      if (v === PAR_DEFAUT) {
        const reco = document.createElement('span');
        reco.className = 'yttools-cm-reco';
        reco.textContent = 'recommandé';
        opt.append(reco);
      }
      opt.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        choisirQuantite(v);
        // Resume deja fait : on reste, pour pouvoir le refaire avec ce nombre.
        if (dossier() && dossier().status === 'ok') remplirMenu(menu); else fermerMenu();
      });
      menu.append(opt);
    }

    const note = document.createElement('p');
    note.className = 'yttools-cm-note';
    note.textContent = 'Plus il y en a, plus YouTube doit en charger d’un coup. Fait trop souvent, ça ressemble '
      + 'à un robot et YouTube peut limiter ton compte quelque temps : garde les grandes quantités pour les vidéos qui comptent.';
    menu.append(note);

    const d = dossier();
    if (d && d.status === 'ok') {
      const refaire = document.createElement('button');
      refaire.type = 'button';
      refaire.className = 'yttools-cm-refaire';
      refaire.textContent = `Refaire le résumé avec ${quantite} commentaires`;
      refaire.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); fermerMenu(); lancer(true); });
      menu.append(refaire);
    }
  }

  /**
   * Le menu est pose dans <body>, sous la fleche : dans l'en-tete des
   * commentaires, un conteneur de YouTube pourrait le rogner. En position
   * absolue dans la page, il suit le defilement tout seul.
   */
  function basculerMenu(fleche) {
    if (menuOuvert()) { fermerMenu(); return; }
    const menu = document.createElement('div');
    menu.id = MENU_ID;
    menu.className = 'yttools-cm-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'Nombre de commentaires à analyser');
    menu.dataset.theme = TV.isDark(fleche.parentElement) ? 'dark' : 'light';
    remplirMenu(menu);
    document.body.append(menu);

    const r = fleche.getBoundingClientRect();
    const largeur = menu.offsetWidth || 300;
    menu.style.top = `${Math.round(r.bottom + window.scrollY + 6)}px`;
    menu.style.left = `${Math.round(Math.max(8, r.right + window.scrollX - largeur))}px`;
    fleche.setAttribute('aria-expanded', 'true');
  }

  // Un clic ailleurs, Echap, un changement de taille ou de page : le menu se ferme.
  document.addEventListener('mousedown', (e) => {
    const m = menuOuvert();
    if (m && !m.contains(e.target) && !(e.target.closest && e.target.closest('.yttools-cm-fleche'))) fermerMenu();
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menuOuvert()) fermerMenu(); }, true);
  window.addEventListener('resize', fermerMenu);
  window.addEventListener('yt-navigate-start', fermerMenu);

  /* ----------------------------------------------------------------- panneau */

  /** La croix : le panneau se ferme, mais le dossier reste en memoire. */
  function fermer() {
    etat = null;
    document.getElementById(CARD_ID)?.remove();
    rafraichir();
  }

  function attente(el, texte) {
    const p = document.createElement('p');
    p.className = 'yttools-ai-wait';
    p.textContent = texte;
    el.append(p);
  }

  /** Le resume (ou l'attente, ou l'erreur) : refait seulement quand l'etat change. */
  function renderBody(el) {
    const d = etat;
    const etatCarte = d ? (d.status === 'collect' ? 'loading' : d.status) : '';
    if (el.dataset.state !== etatCarte) el.dataset.state = etatCarte;
    const cle = d ? `${d.id}|${d.status}|${d.status === 'collect' ? d.n : ''}|${d.cible || ''}` : '';
    if (el.dataset.rendered !== cle) {
      el.dataset.rendered = cle;
      el.dataset.echange = '';
      const body = el.querySelector('.yttools-ai-body');
      const sous = el.querySelector('.yttools-ai-sub');
      body.textContent = '';
      sous.textContent = '';
      if (!d) return;
      if (d.status === 'collect') {
        attente(body, `Chargement des commentaires… ${d.n || 0} / ${d.cible}. ${d.panneau ? 'La liste' : 'La page'} défile un instant puis revient à sa place.`);
      } else if (d.status === 'loading') {
        attente(body, `Gemini lit ${d.n} commentaires… une petite fenêtre s’est ouverte, elle se refermera toute seule.`);
      } else if (d.status === 'error') {
        TV.ai.message(body, TV.ai.erreurLisible(d.error), () => lancer(true));
      } else {
        sous.textContent = `par Gemini · ${d.n} commentaires analysés`;
        if (d.structure) rendreAvis(body, d.structure);
        else TV.ai.renderBlocks(body, d.blocks);       // reponse hors format : telle quelle
        const echange = document.createElement('div');
        echange.className = 'yttools-cm-echange';
        body.append(echange);
      }
    }
    if (d && d.status === 'ok') majEchange(el, d);
    else {
      // Un nouveau resume se prepare : pas de question sur l'ancien.
      const saisie = el.querySelector('.yttools-cm-saisie');
      if (saisie && !saisie.hidden) saisie.hidden = true;
    }
  }

  /* ------------------------------------------ questions sur les commentaires */

  /*
   * Mise en forme facon conversation Gemini : la question dans une bulle a
   * droite, la reponse a gauche avec l'etoile, les sujets en gras, et chaque
   * commentaire cite affiche comme un vrai commentaire (pseudo, likes, mots).
   * Tout est construit en noeuds (textContent) : rien de Gemini n'est
   * interprete comme du HTML.
   */

  const COPIER = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>';
  const FLECHE_HAUT = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M11 20V7.83l-5.59 5.58L4 12l8-8 8 8-1.41 1.41L13 7.83V20z"/></svg>';
  const COULEURS_AVATAR = ['#1d9e75', '#d85a30', '#7f77dd', '#d4537e', '#378add', '#ba7517', '#639922', '#0f6e56'];

  // Un pseudo YouTube : @lettres, chiffres, _ - et des points entre deux caracteres.
  const PSEUDO = /(?<![\p{L}\p{N}_@])@[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*/gu;
  const CITATION = /^(@[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*)\s*[:：–—-]?\s*([\s\S]*)$/u;
  const memePseudo = (a, b) => minuscules(a) === minuscules(b);

  /** Le fil d'un auteur dans la page (le premier s'il en a ecrit plusieurs). */
  function filDe(pseudo) {
    return Array.from(fils()).find((f) => {
      const a = f.querySelector('#author-text');
      return a && memePseudo(clean(a.textContent), pseudo);
    }) || null;
  }

  /**
   * Amene le commentaire a l'ecran et le souligne un instant. Dans un panneau,
   * seule sa liste defile (voir charger()).
   */
  function allerAuCommentaire(pseudo) {
    const fil = filDe(pseudo);
    if (!fil) return false;
    const defile = defileur(zone());
    if (defile) {
      const r = fil.getBoundingClientRect();
      const rd = defile.getBoundingClientRect();
      const top = defile.scrollTop + (r.top - rd.top) - Math.max(0, (defile.clientHeight - r.height) / 2);
      if (defile.scrollTo) defile.scrollTo({ top, behavior: 'smooth' }); else defile.scrollTop = top;
    } else {
      fil.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    fil.classList.add('yttools-cm-vise');
    setTimeout(() => fil.classList.remove('yttools-cm-vise'), 2500);
    return true;
  }

  function lienPseudo(pseudo) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'yttools-cm-pseudo';
    b.textContent = pseudo;
    b.title = 'Voir son commentaire dans la page';
    b.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!allerAuCommentaire(pseudo)) b.title = 'Ce commentaire n’est plus affiché dans la page';
    });
    return b;
  }

  /** Un texte -> noeuds : pseudos cliquables, timecodes en liens. */
  function avecPseudos(texte) {
    const frag = document.createDocumentFragment();
    let pos = 0;
    for (const m of texte.matchAll(PSEUDO)) {
      if (m.index > pos) frag.append(liens(texte.slice(pos, m.index)));
      frag.append(lienPseudo(m[0]));
      pos = m.index + m[0].length;
    }
    if (pos < texte.length) frag.append(liens(texte.slice(pos)));
    return frag;
  }

  /** Le texte d'un bloc, ses passages en gras (bloc.gras) remis en gras. */
  function enLigne(el, bloc) {
    const texte = bloc.text || '';
    let pos = 0;
    for (const g of bloc.gras || []) {
      const i = texte.indexOf(g, pos);
      if (i < 0) continue;
      if (i > pos) el.append(avecPseudos(texte.slice(pos, i)));
      const fort = document.createElement('strong');
      fort.append(avecPseudos(g));
      el.append(fort);
      pos = i + g.length;
    }
    if (pos < texte.length) el.append(avecPseudos(texte.slice(pos)));
  }

  /** Retire UNE paire de guillemets autour de la citation, pas ceux qu'elle contient. */
  function sansGuillemets(t) {
    const m = clean(t).match(/^[«"“]\s*([\s\S]*?)\s*[»"”]$/);
    return m ? m[1] : clean(t);
  }

  /**
   * « @pseudo : « mots » » -> une carte de commentaire. Les likes viennent des
   * commentaires relevés, pas de Gemini. Si sa citation ne se retrouve pas
   * dans le vrai commentaire, c'est le vrai texte qui s'affiche.
   */
  function carteCitation(texte, d) {
    const m = clean(texte).match(CITATION);
    if (!m) {
      const q = document.createElement('blockquote');
      q.className = 'yttools-cm-cite';
      enLigne(q, { text: texte });
      return q;
    }
    const pseudo = m[1];
    const mots = sansGuillemets(m[2]);
    const com = (d.coms || []).find((c) => memePseudo(c.auteur, pseudo)) || null;
    const debut = minuscules(mots).replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 30);
    const fidele = !com || (debut && minuscules(com.texte).replace(/[^\p{L}\p{N}]+/gu, ' ').includes(debut));

    const carte = document.createElement('div');
    carte.className = 'yttools-cm-com';
    const av = document.createElement('span');
    av.className = 'yttools-cm-av';
    av.textContent = (pseudo.replace(/^@/, '')[0] || '?').toUpperCase();
    av.style.background = COULEURS_AVATAR[[...pseudo].reduce((h, c) => (h * 31 + c.codePointAt(0)) >>> 0, 7) % COULEURS_AVATAR.length];
    av.setAttribute('aria-hidden', 'true');

    const corps = document.createElement('div');
    corps.className = 'yttools-cm-com-corps';
    const tete = document.createElement('div');
    tete.className = 'yttools-cm-com-tete';
    tete.append(lienPseudo(com ? com.auteur : pseudo));
    if (com) {
      const likes = document.createElement('span');
      likes.className = 'yttools-cm-likes';
      likes.textContent = `${com.likes} like${com.likes > 1 ? 's' : ''}`;
      tete.append(likes);
    }
    const dit = document.createElement('p');
    dit.className = 'yttools-cm-com-texte';
    const affiche = fidele ? (mots || (com && com.texte) || '') : com.texte;
    dit.append(liens(affiche.length > 400 ? affiche.slice(0, 400) + '…' : affiche));
    corps.append(tete, dit);
    carte.append(av, corps);
    return carte;
  }

  /** Une reponse de Gemini : paragraphes, sous-titres, puces et commentaires cites. */
  function rendreReponse(el, blocks, d) {
    let liste = null;
    for (const b of blocks || []) {
      if (b.type === 'li') {
        if (!liste) { liste = document.createElement('ul'); el.append(liste); }
        const li = document.createElement('li');
        if (b.depth > 0) li.className = 'is-sous';
        enLigne(li, b);
        liste.append(li);
        continue;
      }
      liste = null;
      // Une citation, ou une ligne « @pseudo : « … » » qui en a tout l'air.
      if (b.type === 'p' && (b.cite || /^@\S+\s*:\s*[«"“]/.test(b.text))) {
        el.append(carteCitation(b.text, d));
      } else if (b.type === 'h') {
        const h = document.createElement('p');
        h.className = 'yttools-cm-st';
        h.textContent = b.text.replace(/^#+\s*/, '');
        el.append(h);
      } else {
        const p = document.createElement('p');
        enLigne(p, b);
        el.append(p);
      }
    }
  }

  /** Une question posee, puis sa reponse (ou l'attente, ou l'erreur). */
  function elementsQR(d, x) {
    const q = document.createElement('p');
    q.className = 'yttools-cm-q';
    q.textContent = x.q;                               // textContent : rien n'est interprete

    const r = document.createElement('div');
    r.className = 'yttools-cm-r' + (x.status === 'loading' ? ' is-attente' : '');
    const etoile = document.createElement('span');
    etoile.className = 'yttools-cm-etoile';
    etoile.innerHTML = TV.ai.etoile(20);               // constante, jamais une donnee
    const contenu = document.createElement('div');
    contenu.className = 'yttools-cm-contenu';
    r.append(etoile, contenu);

    if (x.status === 'loading') {
      attente(contenu, `Gemini relit les ${d.coms.length} commentaires pour te répondre… une petite fenêtre s’est ouverte, elle se refermera toute seule.`);
    } else if (x.status === 'error') {
      TV.ai.message(contenu, TV.ai.erreurLisible(x.error), () => { d.qr.splice(d.qr.indexOf(x), 1); demander(x.q, d); });
    } else {
      rendreReponse(contenu, x.blocks, d);
      const actions = document.createElement('div');
      actions.className = 'yttools-cm-actions';
      const copier = document.createElement('button');
      copier.type = 'button';
      copier.className = 'yttools-cm-copier';
      copier.title = 'Copier la réponse';
      copier.setAttribute('aria-label', 'Copier la réponse');
      copier.innerHTML = COPIER;                       // constante, jamais une donnee
      copier.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const ok = await TV.copyText(texteDesBlocs(x.blocks));
        copier.title = ok ? 'Copié' : 'Copie impossible';
        copier.classList.toggle('is-ok', !!ok);
        setTimeout(() => { copier.title = 'Copier la réponse'; copier.classList.remove('is-ok'); }, 1500);
      });
      actions.append(copier);
      contenu.append(actions);
    }
    return [q, r];
  }

  /** Le champ de question, sous le panneau : construit une fois, ce qui y est tape ne se perd pas. */
  function construireSaisie() {
    const saisie = document.createElement('div');
    saisie.className = 'yttools-cm-saisie';
    saisie.hidden = true;

    const ligne = document.createElement('div');
    ligne.className = 'yttools-cm-ligne';
    const champ = document.createElement('input');
    champ.type = 'text';
    champ.className = 'yttools-cm-champ';
    champ.maxLength = 500;
    champ.placeholder = 'Demande à Gemini à propos de ces commentaires';
    champ.title = 'Gemini relit les commentaires et son résumé pour te répondre. Tout reste en mémoire tant que l’onglet est ouvert.';
    champ.setAttribute('aria-label', 'Question à Gemini sur ces commentaires');
    const envoyer = document.createElement('button');
    envoyer.type = 'button';
    envoyer.className = 'yttools-cm-envoyer';
    envoyer.title = 'Demander';
    envoyer.setAttribute('aria-label', 'Demander');
    envoyer.innerHTML = FLECHE_HAUT;                   // constante, jamais une donnee

    const partir = () => {
      const q = clean(champ.value);
      if (!q || !etat || repond(etat)) return;
      champ.value = '';
      demander(q);
    };
    // Les raccourcis de YouTube (k, j, f, espace…) ne doivent pas reagir a la frappe.
    for (const type of ['keydown', 'keyup', 'keypress']) {
      champ.addEventListener(type, (e) => {
        e.stopPropagation();
        if (type === 'keydown' && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); partir(); }
      });
    }
    envoyer.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); partir(); });
    ligne.append(champ, envoyer);
    saisie.append(ligne);
    return saisie;
  }

  /**
   * Les questions et leurs reponses, sous le resume, puis le champ. Le fil
   * n'est refait que quand une question part ou recoit sa reponse.
   */
  function majEchange(el, d) {
    const body = el.querySelector('.yttools-ai-body');
    const echange = body.querySelector('.yttools-cm-echange');
    const cle = d.qr.map((x) => x.status).join(',');
    if (echange && el.dataset.echange !== cle) {
      el.dataset.echange = cle;
      echange.textContent = '';
      d.qr.forEach((x) => echange.append(...elementsQR(d, x)));
      if (d.qr.length) body.scrollTop = body.scrollHeight;      // la derniere reponse a l'ecran
    }

    let saisie = el.querySelector('.yttools-cm-saisie');
    if (!saisie) { saisie = construireSaisie(); el.append(saisie); }
    // Le champ est la des que le resume l'est : pas besoin de le demander.
    if (saisie.hidden) saisie.hidden = false;
    const attend = repond(d);
    const champ = saisie.querySelector('.yttools-cm-champ');
    const envoyer = saisie.querySelector('.yttools-cm-envoyer');
    if (champ.disabled !== attend) champ.disabled = attend;
    if (envoyer.disabled !== attend) envoyer.disabled = attend;
  }

  async function demander(question, d = etat) {
    const q = clean(question);
    if (!d || d.status !== 'ok' || !q || repond(d)) return;
    const texte = promptQuestion(d, q);                // avant d'ajouter la question au fil
    const item = { q, status: 'loading' };
    d.qr.push(item);
    rafraichir();
    const rep = await TV.ai.ask(texte);
    if (rep.ok) Object.assign(item, { status: 'ok', blocks: rep.blocks });
    else Object.assign(item, { status: 'error', error: rep.error });
    rafraichir();
  }

  /* ----------------------------------------------------------------- panneau */

  function placeCard() {
    const z = zone();
    if (!z) return;
    const card = TV.ai.buildCard({ id: CARD_ID, titre: 'Résumé des commentaires', onClose: fermer });
    if (z.panneau) {
      // Panneau d'un Short : en tete de sa liste, qui defile avec les
      // commentaires (l'en-tete de ytd-comments y est en bas, c'est le champ
      // « Ajouter un commentaire »).
      card.classList.add('is-panneau');
      z.liste.prepend(card);
      return;
    }
    // Juste sous l'en-tete, au-dessus de la liste : la ou l'on vient de cliquer.
    z.tete.after(card);
  }

  /** Le panneau est-il avec les commentaires affiches ? */
  function carteEnPlace(card) {
    const z = zone();
    return !!z && (z.panneau ? card.parentElement === z.liste : z.racine.contains(card));
  }

  function refreshCard(el) {
    TV.applyTheme(el);
    renderBody(el);
  }

  function rafraichir() {
    const groupe = document.getElementById(GROUPE_ID);
    if (groupe) refreshButton(groupe);
    let card = document.getElementById(CARD_ID);
    if (etat && etat.id === idCommentaires() && !card && zone()) { placeCard(); card = document.getElementById(CARD_ID); }
    if (card) refreshCard(card);
  }

  /* ------------------------------------------- voile pendant la recuperation */

  /*
   * Pendant que l'extension fait defiler la page pour charger les
   * commentaires, toute la page est floutee sous un message central : on
   * comprend qu'elle a la main, et un clic, la molette ou une touche ne
   * viennent pas la deranger. « Annuler » (ou Echap) arrete tout.
   */
  const VOILE_ID = 'yttools-cm-voile';
  const BULLE = '<svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path fill="currentColor" d="M21.99 4c0-1.1-.89-2-1.99-2H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h14l4 4-.01-18zM18 14H6v-2h12v2zm0-3H6V9h12v2zm0-3H6V6h12v2z"/></svg>';
  const voile = () => document.getElementById(VOILE_ID);
  let collecte = null;                // le dossier en cours de recuperation

  function montrerVoile(d) {
    retirerVoile();
    const v = document.createElement('div');
    v.id = VOILE_ID;
    v.setAttribute('role', 'alertdialog');
    v.setAttribute('aria-modal', 'true');
    v.setAttribute('aria-labelledby', 'yttools-cm-voile-titre');
    v.dataset.theme = TV.isDark(document.querySelector('ytd-app') || document.body) ? 'dark' : 'light';

    const carte = document.createElement('div');
    carte.className = 'yttools-cm-voile-carte';
    const icone = document.createElement('span');
    icone.className = 'yttools-cm-voile-icone';
    icone.innerHTML = BULLE;                           // constante, jamais une donnee
    const titre = document.createElement('p');
    titre.id = 'yttools-cm-voile-titre';
    titre.className = 'yttools-cm-voile-titre';
    titre.textContent = 'Récupération des commentaires en cours';
    const barre = document.createElement('div');
    barre.className = 'yttools-cm-voile-barre';
    barre.setAttribute('role', 'progressbar');
    barre.setAttribute('aria-valuemin', '0');
    barre.setAttribute('aria-valuemax', String(d.cible));
    barre.append(document.createElement('i'));
    const compte = document.createElement('p');
    compte.className = 'yttools-cm-voile-compte';
    const annuler = document.createElement('button');
    annuler.type = 'button';
    annuler.className = 'yttools-cm-voile-annuler';
    annuler.textContent = 'Annuler';
    annuler.title = 'Annuler (Échap)';
    annuler.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); annulerCollecte(); });
    carte.append(icone, titre, barre, compte, annuler);
    v.append(carte);
    document.body.append(v);
    majVoile(d);
    try { annuler.focus({ preventScroll: true }); } catch { /* sans importance */ }
  }

  function majVoile(d) {
    const v = voile();
    if (!v) return;
    const n = Math.min(d.n || 0, d.cible);
    v.querySelector('.yttools-cm-voile-barre i').style.width = `${Math.round((n / d.cible) * 100)}%`;
    v.querySelector('.yttools-cm-voile-barre').setAttribute('aria-valuenow', String(n));
    v.querySelector('.yttools-cm-voile-compte').textContent = `${n} / ${d.cible} commentaires`;
  }

  function retirerVoile() {
    const v = voile();
    if (v) v.remove();
  }

  function annulerCollecte() {
    if (collecte) collecte.annule = true;
    retirerVoile();
  }

  // Pendant le voile : ni molette, ni glisser au doigt, ni raccourcis de YouTube.
  const bloquer = (e) => { if (voile()) e.preventDefault(); };
  window.addEventListener('wheel', bloquer, { capture: true, passive: false });
  window.addEventListener('touchmove', bloquer, { capture: true, passive: false });
  document.addEventListener('keydown', (e) => {
    const v = voile();
    if (!v) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); annulerCollecte(); return; }
    // Seul « Annuler » reste utilisable au clavier.
    if (v.contains(e.target) && (e.key === 'Enter' || e.key === ' ')) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);
  window.addEventListener('yt-navigate-start', () => { if (voile()) annulerCollecte(); });

  /* --------------------------------------------------------------- lancement */

  /** Le bouton principal : resumer, ou, une fois le resume fait, aller au champ de question. */
  function clicPrincipal() {
    const d = dossier();
    if (d && d.status === 'ok') {
      etat = d;
      rafraichir();
      const champ = document.querySelector(`#${CARD_ID} .yttools-cm-champ`);
      if (champ) {
        const saisie = champ.closest('.yttools-cm-saisie');
        if (saisie && saisie.scrollIntoView) saisie.scrollIntoView({ block: 'nearest' });
        champ.focus();
      }
      return;
    }
    if (occupe(d)) { etat = d; rafraichir(); return; }
    lancer();
  }

  async function lancer(forcer = false) {
    const id = idCommentaires();
    const z = zone();
    if (!id || !z) return;
    const connu = cache.get(id);
    if (!forcer && connu && connu.status === 'ok') { etat = connu; rafraichir(); return; }
    if (occupe(connu)) { etat = connu; rafraichir(); return; }

    const cible = quantite;
    const d = { id, status: 'collect', n: fils(z).length, cible, panneau: z.panneau, qr: [] };
    cache.set(id, d);
    etat = d;
    collecte = d;
    rafraichir();
    try {
      // Le voile ne vient que s'il faut vraiment faire defiler la page.
      await charger(cible, (n) => { d.n = n; rafraichir(); majVoile(d); },
        () => !d.annule && etat === d && idCommentaires() === id && z.coms.isConnected, () => montrerVoile(d), z);
    } finally {
      if (collecte === d) collecte = null;
      retirerVoile();
    }

    // Annule, panneau ferme ou autre video pendant le chargement : on abandonne
    // (les commentaires a l'ecran ne seraient plus ceux de cette video).
    if (d.annule || etat !== d || idCommentaires() !== id || !z.coms.isConnected) {
      if (cache.get(id) === d) cache.delete(id);
      if (d.annule && etat === d) fermer(); else rafraichir();
      return;
    }

    const coms = lireCommentaires(tailleMax(cible), z).slice(0, cible);
    if (!coms.length) {
      const ici = { video: 'cette vidéo', short: 'ce Short', post: 'ce post' }[genre()] || 'cette vidéo';
      Object.assign(d, { status: 'error', error: `Aucun commentaire à résumer sur ${ici}.` });
      cache.delete(id);
      rafraichir();
      return;
    }

    Object.assign(d, { status: 'loading', n: coms.length, coms, total: totalAnnonce(z), ...infosVideo() });
    rafraichir();
    const rep = await TV.ai.ask(prompt(coms, d.total, d));
    // Panneau ferme entre-temps : le resume est garde quand meme, et le bouton
    // proposera « Demander plus d'infos ». Seul un nouveau resume le remplace.
    if (cache.get(id) !== d) return;
    if (rep.ok) {
      const structure = structurerAvis(rep.blocks);
      if (structure) d.structure = structure; else d.blocks = rep.blocks;
      d.status = 'ok';
    } else {
      Object.assign(d, { status: 'error', error: rep.error });
      cache.delete(id);
    }
    rafraichir();
  }

  TV.keepMounted({
    id: GROUPE_ID,
    wanted: () => !!zone(),
    place: placeButton,
    refresh: refreshButton,
    enPlace: boutonEnPlace
  });

  TV.keepMounted({
    id: CARD_ID,
    wanted: () => !!etat && etat.id === idCommentaires() && !!zone(),
    place: placeCard,
    refresh: refreshCard,
    enPlace: carteEnPlace
  });

  // Exposes pour les tests uniquement.
  window.__yttoolsComments = {
    lireCommentaires, prompt, promptQuestion, charger, complet, suiteActive, lancer, demander, totalAnnonce, suiteDeLaListe,
    structurerAvis, rendreAvis, choisirQuantite, dossier, QUANTITES, rendreReponse, annulerCollecte,
    zone, idCommentaires, genre, infosVideo, allerAuCommentaire
  };
})();
