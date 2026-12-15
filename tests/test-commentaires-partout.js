/*
 * Resume des commentaires ailleurs que sous une video : panneau des
 * commentaires d'un Short, et publication d'une chaine (/post/ID).
 *
 * Structures relevees sur le vrai YouTube (decembre 2026, sans compte) :
 *  - Short : ytd-shorts > #shorts-panel-container > #anchored-panel >
 *    ytd-engagement-panel-section-list-renderer (visibility EXPANDED). Le
 *    nombre est dans le titre du panneau (#contextual-info) ; la liste defile
 *    dans #sections > #contents ; l'en-tete de ytd-comments y est le champ
 *    « Ajouter un commentaire », en bas. Apres un swipe, le nouveau panneau
 *    n'a plus de target-id.
 *  - Post : ytd-browse[page-subtype=channels] > … > ytd-comments, avec le meme
 *    en-tete que sous une video (#count, #additional-section).
 * Les pseudos et textes sont inventes.
 */
const { EXT } = require('./_outils');
const fs = require('fs');
const { JSDOM, VirtualConsole } = require('jsdom');

const lire = (f) => fs.readFileSync(EXT + f, 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let echecs = 0;
const verifie = (nom, ok, detail) => {
  if (!ok) echecs++;
  console.log((ok ? '  OK   ' : '  ECHEC') + ' ' + nom + (ok || detail === undefined ? '' : '   -> ' + JSON.stringify(detail)));
};

const BLOCS = [
  { type: 'h', level: 2, text: 'Avis' }, { type: 'p', text: 'Positifs : 75 %' }, { type: 'p', text: 'Négatifs : 25 %' },
  { type: 'h', level: 2, text: 'Ce qui plaît' }, { type: 'li', text: 'Le gag de la fin' },
  { type: 'h', level: 2, text: 'Ce qui déplaît' }, { type: 'li', text: 'Trop court' },
  { type: 'h', level: 2, text: 'Ce que les gens demandent' }, { type: 'li', text: 'Une suite, surtout le passage de 0:12' }
];

const FIL = (i) => `<ytd-comment-thread-renderer><ytd-comment-view-model>
    <a id="author-text">@auteur${i}</a><div id="content-text">Commentaire numero ${i}</div><span id="vote-count-middle">${10 + i}</span>
  </ytd-comment-view-model><div id="replies"></div></ytd-comment-thread-renderer>`;
const FILS = (de, a) => Array.from({ length: a - de + 1 }, (_, k) => FIL(de + k)).join('');

const PANNEAU = ({ total, fils, suite = false, commentaires = true }) => `
  <ytd-engagement-panel-section-list-renderer visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED">
    <div id="header"><ytd-engagement-panel-title-header-renderer><div id="header">
      <div id="navigation-button" hidden></div>
      <div id="title-container"><h2 id="title" aria-label="Commentaires ${total}">
        <yt-formatted-string id="title-text">Commentaires</yt-formatted-string>
        <yt-formatted-string id="contextual-info">${total}</yt-formatted-string></h2></div>
      <div id="action-button" hidden></div><div id="action-buttons"></div>
      <div id="menu"><yt-sort-filter-sub-menu-renderer></yt-sort-filter-sub-menu-renderer></div>
      <div id="visibility-button"><button aria-label="Fermer"></button></div>
    </div><div id="subheader"></div></ytd-engagement-panel-title-header-renderer></div>
    <div id="content"><ytd-section-list-renderer><div id="contents">${commentaires ? `
      <ytd-comments engagement-panel><ytd-item-section-renderer id="sections">
        <div id="header"><ytd-comments-header-renderer engagement-panel><div id="title"></div><h2 id="count"></h2>
          <div id="simple-box">Ajouter un commentaire…</div></ytd-comments-header-renderer></div>
        <div id="spinner-container"></div>
        <div id="contents" class="liste" style="overflow-y: auto">${fils}${suite ? '<ytd-continuation-item-renderer></ytd-continuation-item-renderer>' : ''}</div>
        <div id="continuations"></div>
      </ytd-item-section-renderer></ytd-comments>` : '<ytd-message-renderer>Les commentaires sont désactivés.</ytd-message-renderer>'}
    </div></ytd-section-list-renderer></div>
  </ytd-engagement-panel-section-list-renderer>`;

const SHORT = (panneau) => `<ytd-app><div id="content"><ytd-page-manager id="page-manager">
  <ytd-watch-flexy hidden><div id="below"><ytd-comments id="comments" hidden></ytd-comments></div></ytd-watch-flexy>
  <ytd-shorts><div id="shorts-container"><div id="shorts-inner-container">
    <ytd-reel-video-renderer><div id="carousel-player-slide"><reel-action-bar-view-model>
      <button aria-label="Afficher 3 commentaires"></button></reel-action-bar-view-model>
      <yt-shorts-video-title-view-model><h1>Mon Short de test</h1></yt-shorts-video-title-view-model>
      <yt-reel-channel-bar-view-model><a href="/@chaine_test">@chaine_test</a></yt-reel-channel-bar-view-model>
    </div></ytd-reel-video-renderer>
  </div></div>
  <div id="shorts-panel-container"><div id="anchored-panel">${panneau}</div></div></ytd-shorts>
</ytd-page-manager></div></ytd-app>`;

const POST = `<ytd-app><div id="content"><ytd-page-manager id="page-manager">
  <ytd-watch-flexy hidden><div id="below"><ytd-comments id="comments" hidden><ytd-item-section-renderer id="sections">
    <div id="header"><ytd-comments-header-renderer><h2 id="count">99 commentaires</h2><div id="additional-section"></div></ytd-comments-header-renderer></div>
    <div id="contents">${FIL(90)}</div></ytd-item-section-renderer></ytd-comments></div></ytd-watch-flexy>
  <ytd-browse page-subtype="channels"><ytd-two-column-browse-results-renderer><div id="primary"><ytd-section-list-renderer><div id="contents">
    <ytd-item-section-renderer><div id="contents"><ytd-backstage-post-thread-renderer><ytd-backstage-post-renderer>
      <a id="author-text">Ma Chaîne</a><div id="content-text">Quel jeu voulez-vous voir la semaine prochaine ?</div>
    </ytd-backstage-post-renderer></ytd-backstage-post-thread-renderer></div></ytd-item-section-renderer>
    <ytd-comments id="comments"><ytd-item-section-renderer id="sections">
      <div id="header"><ytd-comments-header-renderer><div id="title"><h2 id="count"><yt-formatted-string>4 commentaires</yt-formatted-string></h2>
        <div id="additional-section"><yt-sort-filter-sub-menu-renderer>Trier par</yt-sort-filter-sub-menu-renderer></div></div></ytd-comments-header-renderer></div>
      <div id="contents">${FILS(1, 4)}</div>
    </ytd-item-section-renderer></ytd-comments>
  </div></ytd-section-list-renderer></div></ytd-two-column-browse-results-renderer></ytd-browse>
</ytd-page-manager></div></ytd-app>`;

function page(url, corps) {
  const vc = new VirtualConsole();
  ['jsdomError', 'error', 'warn'].forEach((e) => vc.on(e, () => {}));
  const dom = new JSDOM(`<!doctype html><html lang="fr"><head><title>Mon onglet - YouTube</title></head><body>${corps}</body></html>`,
    { url, runScripts: 'outside-only', virtualConsole: vc, pretendToBeVisual: true });   // sinon document.hidden : le filet de securite de keepMounted ne tourne pas
  const { window } = dom;
  const doc = window.document;
  const prompts = [];
  const page = { fenetre: 0 };     // gestes qui font defiler la PAGE (interdits dans un panneau)
  window.scrollTo = () => { page.fenetre++; };
  window.scrollBy = () => { page.fenetre++; };
  window.Element.prototype.scrollIntoView = function () { page.fenetre++; };
  window.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  window.chrome = {
    storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: { addListener: () => {} } },
    runtime: { sendMessage: (m) => { prompts.push(m.prompt); return new Promise((r) => setTimeout(() => r({ ok: true, blocks: BLOCS }), 60)); } }
  };
  global.window = window; global.document = doc; global.NodeFilter = window.NodeFilter;
  window.eval(lire('common.js'));
  window.eval(lire('summary.js'));
  window.eval(lire('comments.js'));
  const naviguer = (u) => { window.history.pushState({}, '', u); window.dispatchEvent(new window.Event('yt-navigate-finish')); };
  return { window, doc, prompts, page, naviguer, C: window.__yttoolsComments };
}

/** Fait d'une liste un ascenseur : arrivee en bas, YouTube ajoute un lot. */
function ascenseur(doc, { lots, parLot, debut }) {
  const liste = doc.querySelector('.liste');
  let haut = 120;
  const positions = [];
  let charges = 0;
  let enCours = false;
  Object.defineProperty(liste, 'scrollHeight', { get: () => 5000 + charges * 1000, configurable: true });
  Object.defineProperty(liste, 'clientHeight', { get: () => 800, configurable: true });
  Object.defineProperty(liste, 'scrollTop', {
    get: () => haut,
    set: (v) => {
      haut = v; positions.push(v);
      if (v < liste.scrollHeight - 900 || enCours || charges >= lots) return;
      enCours = true;
      setTimeout(() => {
        const n = debut + charges * parLot;
        charges++;
        const suite = liste.querySelector('ytd-continuation-item-renderer');
        suite.insertAdjacentHTML('beforebegin', FILS(n, n + parLot - 1));
        if (charges >= lots) suite.remove();
        enCours = false;
      }, 80);
    },
    configurable: true
  });
  return { positions, haut: () => haut };
}

(async () => {
  console.log('1. Short : bouton dans le panneau des commentaires');
  {
    const p = page('https://www.youtube.com/shorts/AbCdEfGh123', SHORT(PANNEAU({ total: 3, fils: FILS(1, 3) })));
    await sleep(700);
    verifie('l’id du Short est reconnu', p.C.idCommentaires() === 'AbCdEfGh123' && p.C.genre() === 'short', p.C.idCommentaires());
    const z = p.C.zone();
    verifie('commentaires lus dans le panneau ouvert, pas dans la page cachee', z && z.panneau && p.C.lireCommentaires().length === 3);
    verifie('total lu dans le titre du panneau (« Commentaires 3 »)', p.C.totalAnnonce() === 3, p.C.totalAnnonce());
    const groupe = p.doc.getElementById('yttools-comments-groupe');
    verifie('bouton sur sa ligne, juste sous la barre de titre du panneau (relevé réel : #header puis #subheader)',
      groupe && groupe.previousElementSibling === p.doc.querySelector('ytd-engagement-panel-title-header-renderer > [id="header"]') &&
      groupe.nextElementSibling === p.doc.querySelector('ytd-engagement-panel-title-header-renderer > [id="subheader"]') && groupe.classList.contains('is-rangee'));
    verifie('libellé complet', groupe && groupe.querySelector('.yttools-ai-label').textContent === 'Résumer 100 commentaires', groupe && groupe.querySelector('.yttools-ai-label').textContent);
    verifie('un seul bouton (rien dans la page vidéo cachée)', p.doc.querySelectorAll('#yttools-comments-groupe').length === 1);

    groupe.querySelector('#yttools-comments-btn').click();
    await sleep(400);
    verifie('tout est là : envoyé à Gemini tout de suite, sans voile ni défilement',
      p.prompts.length === 1 && !p.doc.getElementById('yttools-cm-voile') && p.page.fenetre === 0, { prompts: p.prompts.length, fenetre: p.page.fenetre });
    const pr = p.prompts[0] || '';
    verifie('prompt : « commentaires de ce Short YouTube »', /^Résume les commentaires de ce Short YouTube/.test(pr), pr.split('\n')[0]);
    verifie('… avec son titre et sa chaîne', /\nTitre : Mon Short de test\n/.test(pr) && /\nChaîne : @chaine_test\n/.test(pr));
    verifie('… et les 3 commentaires', /Commentaire numero 1/.test(pr) && /Commentaire numero 3/.test(pr));
    const card = p.doc.getElementById('yttools-comments-card');
    verifie('résumé en tête de la liste du panneau', card && card.parentElement === p.doc.querySelector('.liste') && card === card.parentElement.firstElementChild && card.classList.contains('is-panneau'));
    verifie('jauge et points affichés', card && card.querySelector('.yttools-cm-jauge, [class*="jauge"]') && /Le gag de la fin/.test(card.textContent));
    verifie('un timecode sous un Short reste du texte (rien à lire à cet endroit)', card && !card.querySelector('a.yttools-ai-ts') && /0:12/.test(card.textContent));
    verifie('le bouton propose ensuite « Demander plus d’infos »', groupe.isConnected && groupe.querySelector('.yttools-ai-label').textContent === 'Demander plus d’infos', groupe.querySelector('.yttools-ai-label').textContent);

    // Swipe : YouTube retire le panneau et en met un neuf, sans target-id, pour le Short suivant.
    p.doc.querySelector('ytd-engagement-panel-section-list-renderer').remove();
    p.naviguer('/shorts/ZyXwVuTs987');
    p.doc.getElementById('anchored-panel').insertAdjacentHTML('beforeend', PANNEAU({ total: 2, fils: FILS(5, 6) }));
    await sleep(900);
    const g2 = p.doc.getElementById('yttools-comments-groupe');
    verifie('Short suivant : le bouton revient dans le nouveau panneau', g2 && p.doc.querySelector('ytd-engagement-panel-section-list-renderer').contains(g2));
    verifie('… sans le résumé du Short précédent', !p.doc.getElementById('yttools-comments-card') && g2 && g2.querySelector('.yttools-ai-label').textContent === 'Résumer 100 commentaires');

    p.doc.querySelector('ytd-engagement-panel-section-list-renderer').setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
    await sleep(1700);
    verifie('panneau fermé : plus de bouton', !p.doc.getElementById('yttools-comments-groupe'));
  }

  console.log('\n2. Short : la suite se charge dans le panneau, pas dans la page');
  {
    const p = page('https://www.youtube.com/shorts/AbCdEfGh123', SHORT(PANNEAU({ total: 60, fils: FILS(1, 20), suite: true })));
    const asc = ascenseur(p.doc, { lots: 2, parLot: 20, debut: 21 });
    await sleep(700);
    p.doc.getElementById('yttools-comments-btn').click();
    await sleep(150);
    verifie('voile pendant la récupération', !!p.doc.getElementById('yttools-cm-voile'));
    for (let i = 0; i < 60 && !p.prompts.length; i++) await sleep(100);
    const pr = p.prompts[0] || '';
    verifie('60 commentaires récupérés en faisant défiler la liste du panneau', (pr.match(/Commentaire numero/g) || []).length === 60, (pr.match(/Commentaire numero/g) || []).length);
    verifie('la page, elle, n’a jamais défilé (le Short suivant ne vient pas)', p.page.fenetre === 0, p.page.fenetre);
    verifie('la liste est remise où elle était', asc.haut() === 120, asc.haut());
    verifie('le voile s’en va', !p.doc.getElementById('yttools-cm-voile'));
  }

  console.log('\n3. Short : commentaires désactivés, ou panneau sans repère de suite');
  {
    const p = page('https://www.youtube.com/shorts/AbCdEfGh123', SHORT(PANNEAU({ total: '', fils: '', commentaires: false })));
    await sleep(700);
    verifie('commentaires désactivés : pas de bouton', !p.doc.getElementById('yttools-comments-groupe'));

    // « 7 » au titre mais 5 fils : des commentaires supprimes ; pas de suite a charger.
    const q = page('https://www.youtube.com/shorts/AbCdEfGh123', SHORT(PANNEAU({ total: 7, fils: FILS(1, 5) })));
    await sleep(700);
    const t0 = Date.now();
    q.doc.getElementById('yttools-comments-btn').click();
    for (let i = 0; i < 60 && !q.prompts.length; i++) await sleep(50);
    verifie('total qui ne tombe pas juste : envoyé vite, sans voile', q.prompts.length === 1 && Date.now() - t0 < 2200 && q.page.fenetre === 0, Date.now() - t0);
  }

  console.log('\n4. Publication d’une chaîne (/post/ID)');
  {
    const p = page('https://www.youtube.com/post/UgkxTestPost123', POST);
    await sleep(700);
    verifie('l’id du post est reconnu', p.C.idCommentaires() === 'UgkxTestPost123' && p.C.genre() === 'post');
    const groupe = p.doc.getElementById('yttools-comments-groupe');
    verifie('bouton à côté de « Trier par », comme sous une vidéo',
      groupe && groupe.parentElement === p.doc.querySelector('ytd-browse #additional-section') && !groupe.classList.contains('is-rangee'));
    verifie('libellé complet', groupe && groupe.querySelector('.yttools-ai-label').textContent === 'Résumer 100 commentaires', groupe && groupe.querySelector('.yttools-ai-label').textContent);
    verifie('rien de la page vidéo cachée n’est lu', p.C.lireCommentaires().length === 4 && p.C.totalAnnonce() === 4, p.C.totalAnnonce());
    groupe.querySelector('#yttools-comments-btn').click();
    await sleep(400);
    const pr = p.prompts[0] || '';
    verifie('prompt : « commentaires de ce post YouTube »', /^Résume les commentaires de ce post YouTube/.test(pr), pr.split('\n')[0]);
    verifie('… avec le texte du post et la chaîne', /\nTexte du post : Quel jeu voulez-vous voir la semaine prochaine \?\n/.test(pr) && /\nChaîne : Ma Chaîne\n/.test(pr));
    const card = p.doc.getElementById('yttools-comments-card');
    verifie('résumé juste sous l’en-tête des commentaires du post', card && card.previousElementSibling === p.doc.querySelector('ytd-browse ytd-comments-header-renderer'));

    p.naviguer('/@machaine/videos');
    await sleep(700);
    verifie('hors du post : plus de bouton', !p.doc.getElementById('yttools-comments-groupe'));
  }

  console.log('\n' + (echecs ? echecs + ' ECHEC(S)' : 'tout passe'));
  process.exit(echecs ? 1 : 0);
})();
