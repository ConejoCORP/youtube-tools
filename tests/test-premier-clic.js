/*
 * Le bouton de transcription au PREMIER clic d'un onglet.
 *
 * Structure relevee sur le vrai YouTube (novembre 2026) : la page d'avant
 * (recherche, playlist…) vient en premier dans le document, avec un
 * #top-level-buttons-computed dans le menu de ses videos ; la page video est
 * preparee d'avance, CACHEE, apres elle. Au clic, l'adresse change d'abord,
 * puis les deux pages echangent leur attribut hidden, et le bouton J'aime
 * n'arrive que plus tard.
 *
 * L'ancienne version posait le bouton dans la page d'avant, devenue invisible,
 * et le croyait en place. Elle echoue a ce test.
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

const LIGNE = '<ytd-video-renderer><div id="menu"><ytd-menu-renderer><div id="top-level-buttons-computed"></div></ytd-menu-renderer></div></ytd-video-renderer>';
const RECHERCHE = `<ytd-search>${LIGNE.repeat(3)}</ytd-search>`;
const PLAYLIST = '<ytd-browse page-subtype="playlist"><div id="menu"><ytd-menu-renderer><div id="top-level-buttons-computed">'
  + '<ytd-toggle-button-renderer><button aria-label="J’aime, 999 personnes">x</button></ytd-toggle-button-renderer></div></ytd-menu-renderer></div>'
  + '<ytd-text-inline-expander><div id="expand">Plus</div></ytd-text-inline-expander></ytd-browse>';
const VIDEO = `<ytd-watch-flexy hidden><div id="below"><ytd-watch-metadata><h1>Titre</h1><div id="above-the-fold">
  <div id="top-row"><div id="owner"></div><div id="actions"><div id="actions-inner"><div id="menu"></div></div></div></div></div>
  <div id="description"><ytd-text-inline-expander><div id="expand">de la video</div></ytd-text-inline-expander></div></ytd-watch-metadata>
  <div id="info-contents" hidden><ytd-video-primary-info-renderer><div id="top-level-buttons-computed"></div></ytd-video-primary-info-renderer></div></div>
  <div id="secondary"><div id="secondary-inner"><div id="panels"></div><div id="related"></div></div></div>
  <ytd-comments><ytd-comment-thread-renderer><div id="top-level-buttons-computed"></div></ytd-comment-thread-renderer></ytd-comments></ytd-watch-flexy>`;
const J_AIME = '<ytd-menu-renderer><div id="top-level-buttons-computed"><segmented-like-dislike-button-view-model><button aria-label="J’aime, 12 autres personnes">12</button></segmented-like-dislike-button-view-model></div></ytd-menu-renderer>';

function onglet(avant, url) {
  const vc = new VirtualConsole();
  ['jsdomError', 'error', 'warn'].forEach((e) => vc.on(e, () => {}));
  const dom = new JSDOM(`<!doctype html><html lang="fr"><body><ytd-app><ytd-page-manager id="page-manager">${avant}${VIDEO}</ytd-page-manager></ytd-app></body></html>`,
    { url, runScripts: 'outside-only', virtualConsole: vc, pretendToBeVisual: true });
  const { window } = dom;
  const doc = window.document;
  window.chrome = { storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: { addListener: () => {} } }, runtime: { sendMessage: async () => ({}) } };
  for (const f of ['common.js', 'transcript.js', 'summary.js']) window.eval(lire(f));

  const pages = () => Array.from(doc.querySelectorAll('ytd-page-manager > *'));
  const montrer = (tag) => pages().forEach((p) => p.toggleAttribute('hidden', p.tagName.toLowerCase() !== tag));
  const evt = (n) => window.dispatchEvent(new window.CustomEvent(n));
  return {
    window, doc, montrer, evt,
    boutons: () => doc.querySelectorAll('[id="yttools-transcript-btn"]'),
    chez: () => { const b = doc.getElementById('yttools-transcript-btn'); return b ? (b.closest('ytd-search, ytd-browse, ytd-watch-flexy, ytd-comments') || {}).tagName + ' > ' + (b.parentElement.id || b.parentElement.tagName) : null; },
    // Un clic sur une video, dans l'ordre du vrai YouTube.
    async cliquer(adresse, { entre = 250, reponse = 900 } = {}) {
      evt('yt-navigate-start');
      window.history.pushState({}, '', adresse);
      pages()[0].append(doc.createElement('i'));            // la page d'avant bouge encore
      await sleep(entre);
      montrer('ytd-watch-flexy');
      await sleep(reponse);
      evt('yt-navigate-finish');
      const menu = doc.querySelector('ytd-watch-metadata #actions-inner #menu');
      if (!menu.firstElementChild) menu.innerHTML = J_AIME;
      evt('yt-page-data-updated');
      await sleep(1200);
    },
    async quitter(adresse, tag) {
      window.history.pushState({}, '', adresse);
      montrer(tag);
      evt('yt-navigate-finish');
      await sleep(1000);
    }
  };
}

const BON = 'YTD-WATCH-FLEXY > actions';

(async () => {
  console.log('1. Recherche -> premiere video de l’onglet');
  {
    const o = onglet(RECHERCHE, 'https://www.youtube.com/results?search_query=x');
    await sleep(900);
    verifie('rien hors d’une video', o.boutons().length === 0);
    const observe = [];
    const fin = o.cliquer('/watch?v=aaaaaaaaaaa');
    for (let i = 0; i < 22; i++) { await sleep(100); observe.push(o.chez()); }
    await fin;
    verifie('jamais pose dans la page d’avant, meme un instant', observe.every((x) => x === null || x === BON), observe);
    verifie('pose sur la video affichee', o.chez() === BON, o.chez());
    verifie('un seul bouton', o.boutons().length === 1, o.boutons().length);
    const b = o.boutons()[0];
    verifie('au bout de la rangee d’actions', b && b.previousElementSibling && b.previousElementSibling.id === 'actions-inner');

    // YouTube refait l'interieur de la rangee : le bouton n'y vit pas, il reste.
    o.doc.querySelector('#actions-inner').innerHTML = '<div id="menu"></div>';
    await sleep(700);
    verifie('YouTube refait sa rangee : le bouton n’a pas bouge', o.boutons()[0] === b && b.isConnected);

    console.log('\n2. Retour a la recherche, puis une autre video');
    await o.quitter('/results?search_query=x', 'ytd-search');
    verifie('retire hors d’une video', o.boutons().length === 0);
    await o.cliquer('/watch?v=bbbbbbbbbbb');
    verifie('de nouveau au bon endroit', o.chez() === BON && o.boutons().length === 1, o.chez());

    console.log('\n3. Video -> video');
    const avant = o.boutons()[0];
    o.window.history.pushState({}, '', '/watch?v=ccccccccccc');
    o.evt('yt-navigate-finish');
    await sleep(900);
    verifie('toujours la, sans clignoter', o.boutons()[0] === avant);
  }

  console.log('\n4. Playlist -> premiere video');
  {
    const o = onglet(PLAYLIST, 'https://www.youtube.com/playlist?list=PL1');
    await sleep(800);
    await o.cliquer('/watch?v=ddddddddddd&list=PL1');
    verifie('au bon endroit', o.chez() === BON, o.chez());
    const TV = o.window.__yttools;
    verifie('description a deplier : celle de la video, pas celle de la playlist',
      TV.chercher('ytd-text-inline-expander #expand').textContent === 'de la video'
      && o.doc.querySelector('ytd-text-inline-expander #expand').textContent === 'Plus');
  }

  console.log('\n5. YouTube tres lent : la page video reste cachee 4 s');
  {
    const o = onglet(RECHERCHE, 'https://www.youtube.com/results?search_query=x');
    await sleep(800);
    await o.cliquer('/watch?v=eeeeeeeeeee', { entre: 4000, reponse: 300 });
    verifie('au bon endroit quand meme', o.chez() === BON && o.boutons().length === 1, o.chez());
  }

  console.log('\n6. Page silencieuse : affichee sans rien d’autre, ni evenement');
  {
    const o = onglet(RECHERCHE, 'https://www.youtube.com/results?search_query=x');
    await sleep(800);
    o.window.history.pushState({}, '', '/watch?v=fffffffffff');
    await sleep(300);
    o.montrer('ytd-watch-flexy');                 // seul un attribut change
    await sleep(3400);
    verifie('le filet le pose tout seul', o.chez() === BON, o.chez());
  }

  console.log('\n7. Un bouton mal pose est remis en place');
  {
    const o = onglet(RECHERCHE, 'https://www.youtube.com/results?search_query=x');
    await sleep(800);
    await o.cliquer('/watch?v=ggggggggggg');
    const b = o.boutons()[0];
    o.doc.querySelector('ytd-search #top-level-buttons-computed').append(b);   // l'etat laisse par l'ancienne version
    await sleep(2200);
    verifie('sorti de la page cachee, repose sur la video', o.chez() === BON && o.boutons().length === 1, o.chez());
    o.boutons()[0].remove();
    await sleep(900);
    verifie('retire par la page : il revient', o.chez() === BON, o.chez());
  }

  console.log('\n8. Adresse /live/… (direct ou rediffusion)');
  {
    const o = onglet(RECHERCHE, 'https://www.youtube.com/results?search_query=x');
    await sleep(800);
    await o.cliquer('/live/hhhhhhhhhhh?si=abc');
    verifie('reconnue comme une video', o.window.__yttools.videoId() === 'hhhhhhhhhhh');
    verifie('bouton pose', o.chez() === BON, o.chez());
    await o.quitter('/shorts/iiiiiiiiiii', 'ytd-search');
    verifie('pas sur un Short', o.window.__yttools.videoId() === '' && o.boutons().length === 0);
  }

  console.log('\n9. Mises en page inattendues');
  {
    // Sans #actions : a cote du J'aime, ou qu'il soit (mais pas dans un commentaire).
    const o = onglet(RECHERCHE, 'https://www.youtube.com/results?search_query=x');
    await sleep(700);
    const meta = o.doc.querySelector('ytd-watch-metadata');
    meta.querySelector('#actions').remove();
    meta.querySelector('#top-row').insertAdjacentHTML('beforeend', J_AIME);
    o.window.history.pushState({}, '', '/watch?v=jjjjjjjjjjj');
    o.montrer('ytd-watch-flexy');
    o.evt('yt-navigate-finish');
    await sleep(1400);
    const b = o.boutons()[0];
    verifie('sans #actions : juste apres le J’aime', b && b.previousElementSibling && /^SEGMENTED-LIKE/.test(b.previousElementSibling.tagName), o.chez());

    // Page dont YouTube aurait renomme le conteneur : on cherche dans le document.
    const p = onglet('', 'https://www.youtube.com/watch?v=kkkkkkkkkkk');
    const flexy = p.doc.querySelector('ytd-watch-flexy');
    const autre = p.doc.createElement('ytd-watch-nouvelle');
    autre.append(...flexy.childNodes);
    flexy.replaceWith(autre);
    await sleep(1600);
    verifie('conteneur de page inconnu : le bouton est quand meme pose', p.boutons().length === 1
      && p.boutons()[0].parentElement.id === 'actions', p.chez());
  }

  console.log('\n' + (echecs ? echecs + ' ECHEC(S)' : 'tout passe'));
  process.exit(echecs ? 1 : 0);
})();
