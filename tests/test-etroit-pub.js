/*
 * Fenetre etroite, publicite et panneau de transcription, d'apres la structure
 * relevee sur le vrai YouTube (novembre 2026) :
 *
 *  - sous 1000 px environ, une seule colonne : #secondary n'est plus affiche et
 *    YouTube deplace #related sous la video, dans #below. Le classement et le
 *    resume y restaient, invisibles ;
 *  - pendant une pub, #movie_player porte ad-showing ; le lecteur et la balise
 *    video donnent la duree de la PUB ;
 *  - sur une video a chapitres, « Dans cette video » (sans target-id) remplace
 *    l'ancien panneau de transcription, qui reste dans la page, cache.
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

const ID = 'abc123XYZ_1';
const SEGMENTS = [[0, 'Bonjour'], [30, 'le moteur'], [60, 'la batterie'], [90, 'la suite'], [120, 'encore'], [7200, 'loin'], [10800, 'plus loin'], [15000, 'la fin'], [15500, 'au revoir']]
  .map(([s, t]) => {
    const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const p = (n) => String(n).padStart(2, '0');
    return `<div><div><span>${h ? h + ':' + p(m) : m}:${p(s % 60)}</span></div><div>${t}</div></div>`;
  }).join('');

const ANCIEN = `<ytd-engagement-panel-section-list-renderer target-id="engagement-panel-searchable-transcript" visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN">
  <div id="header"><div id="visibility-button"><button aria-label="Fermer la transcription"></button></div></div></ytd-engagement-panel-section-list-renderer>`;
const NOUVEAU = `<ytd-engagement-panel-section-list-renderer id="nouveau" visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN">
  <div id="header"><div id="visibility-button"><button aria-label="Fermer"></button></div></div><div id="content">${SEGMENTS}</div></ytd-engagement-panel-section-list-renderer>`;
const PANNEAUX = `<div id="panels">${ANCIEN}${NOUVEAU}</div>`;
const RELATED = '<div id="related"><ytd-watch-next-secondary-results-renderer><div>suggestions</div></ytd-watch-next-secondary-results-renderer><div id="related-skeleton"><div id="related"></div></div></div>';

function page({ etroit = false, pub = false, dureePont = 15550, dureeVue = '4:19:10' } = {}) {
  const vc = new VirtualConsole();
  ['jsdomError', 'error', 'warn'].forEach((e) => vc.on(e, () => {}));
  const dom = new JSDOM(`<!doctype html><html lang="fr"><body><ytd-app><ytd-page-manager>
    <ytd-watch-flexy ${etroit ? 'is-single-column' : 'is-two-columns_'}><div id="columns">
      <div id="primary"><div id="primary-inner">
        <div id="player"><div id="movie_player" class="${pub ? 'ad-created ad-showing ad-interrupting' : 'ad-created'}">
          <video class="html5-main-video"></video><span class="ytp-time-duration">${dureeVue}</span></div></div>
        <div id="below"><div id="shopping-timely-shelf"></div>${etroit ? PANNEAUX : ''}
          <div><ytd-watch-metadata><h1>Ma vidéo</h1><div id="actions"><div id="actions-inner"></div></div>
            <div id="description"><button id="ouvrir" aria-label="Afficher la transcription">Afficher la transcription</button></div></ytd-watch-metadata></div>
          <div id="suite">${etroit ? RELATED : ''}<ytd-comments></ytd-comments></div></div>
      </div></div>
      <div id="secondary"><div id="secondary-inner">${etroit ? '' : PANNEAUX + RELATED}<div id="persistent-panel-container"></div></div></div>
    </div></ytd-watch-flexy></ytd-page-manager></ytd-app></body></html>`,
    { url: 'https://www.youtube.com/watch?v=' + ID, runScripts: 'outside-only', virtualConsole: vc, pretendToBeVisual: true });
  const { window } = dom;
  const doc = window.document;
  const v = doc.querySelector('video');
  Object.defineProperty(v, 'duration', { get: () => (pub ? 6.041 : 15550), configurable: true });
  v.play = () => Promise.resolve();

  const panneau = (p, ouvert) => p.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_' + (ouvert ? 'EXPANDED' : 'HIDDEN'));
  const fermes = [];
  doc.getElementById('ouvrir').addEventListener('click', () => panneau(doc.getElementById('nouveau'), true));
  doc.querySelectorAll('#visibility-button button').forEach((b) => b.addEventListener('click', () => {
    const p = b.closest('ytd-engagement-panel-section-list-renderer');
    fermes.push(p.id || 'ancien');
    panneau(p, false);
  }));

  const reponse = { ok: true, blocks: [
    { type: 'h', level: 2, text: 'En bref' }, { type: 'p', text: 'Un essai.' }, { type: 'h', level: 2, text: 'Chapitres' },
    { type: 'h', level: 3, text: 'Début [0:30]' }, { type: 'li', depth: 0, text: 'Un point [1:00]' },
    { type: 'h', level: 3, text: 'Fin [4:10:00]' }, { type: 'li', depth: 0, text: 'Le mot de la fin [4:18:20]' }] };
  const envoyes = [];
  window.chrome = {
    storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: { addListener: () => {} } },
    runtime: { sendMessage: (m) => { envoyes.push(m.prompt || ''); return new Promise((r) => setTimeout(() => r(reponse), 100)); } }
  };
  window.navigator.clipboard = { writeText: async () => {} };
  if (dureePont !== null) doc.documentElement.setAttribute('data-yttools-rank-src', JSON.stringify({ id: ID, duree: dureePont, tags: [] }));
  global.window = window; global.document = doc; global.NodeFilter = window.NodeFilter;
  window.eval(lire('common.js'));
  window.__yttoolsRank = { computeRanking: async () => ({ status: 'too-early', ageHours: 3 }) };
  for (const f of ['transcript.js', 'summary.js', 'rank.js']) window.eval(lire(f));

  const clic = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  return {
    window, doc, fermes, envoyes, clic, nouveau: doc.getElementById('nouveau'),
    ou: (id) => { const e = doc.getElementById(id); return e ? `${e.parentElement.id || e.parentElement.tagName.toLowerCase()} avant ${(e.nextElementSibling || {}).id || '-'}` : null; },
    async copier() {
      clic(doc.getElementById('yttools-transcript-btn'));
      for (let i = 0; i < 60 && !window.__yttools.lastTranscript; i++) await sleep(100);
      await sleep(150);
      return window.__yttools.lastTranscript;
    },
    // YouTube change de mise en page : il DEPLACE ses blocs.
    basculer(versEtroit) {
      const related = doc.querySelector('#related');
      const panels = doc.getElementById('panels');
      if (versEtroit) { doc.getElementById('suite').prepend(related); doc.getElementById('shopping-timely-shelf').after(panels); }
      else { const s = doc.getElementById('secondary-inner'); s.prepend(panels); s.append(related); }
    }
  };
}

(async () => {
  console.log('1. Duree : une publicite ne la fausse plus');
  {
    const p = page({ pub: true, dureeVue: '0:06' });
    await sleep(900);
    const t = await p.copier();
    verifie('copie pendant une pub : la duree de la VIDEO', t && t.meta.duree === '4:19:10' && t.meta.duree_s === 15550, t && [t.meta.duree, t.meta.duree_s]);

    const q = page({ dureeVue: '4:19:09' });
    await sleep(900);
    const t2 = await q.copier();
    verifie('sans pub : celle du lecteur, telle quelle', t2 && t2.meta.duree === '4:19:09', t2 && t2.meta.duree);

    const r = page({ dureeVue: '3:33' });
    await sleep(900);
    const t3 = await r.copier();
    verifie('lecteur encore sur la video d’avant : la bonne quand meme', t3 && t3.meta.duree === '4:19:10', t3 && t3.meta.duree);

    const s = page({ pub: true, dureeVue: '0:06', dureePont: null });
    await sleep(900);
    const t4 = await s.copier();
    verifie('duree inconnue pendant une pub : vide plutot que fausse', t4 && t4.meta.duree === '', t4 && t4.meta.duree);

    const l = page({ dureeVue: '12:00', dureePont: 0 });
    await sleep(900);
    const t5 = await l.copier();
    verifie('direct (YouTube ne declare pas de duree) : celle du lecteur', t5 && t5.meta.duree === '12:00', t5 && t5.meta.duree);
    const F = l.window.__yttools.formatDuree;
    verifie('format du lecteur', F(6) === '0:06' && F(95) === '1:35' && F(3600) === '1:00:00' && F(15550) === '4:19:10');
  }

  console.log('\n2. Resume demande pendant une publicite');
  {
    const p = page({ pub: true, dureeVue: '0:06' });
    await sleep(900);
    await p.copier();
    await sleep(700);
    p.clic(p.doc.getElementById('yttools-ai-btn') || p.doc.querySelector('.yttools-ai-btn'));
    await sleep(700);
    verifie('le nombre de chapitres suit la vraie duree (8, pas 3)', /en 8 chapitres environ/.test(p.envoyes[0] || ''), (p.envoyes[0] || '').match(/en \d+ chapitres/));
    const refs = [...p.doc.querySelectorAll('#yttools-summary-card .yttools-ai-ref')].map((a) => a.dataset.t);
    verifie('tous les timecodes sont gardes, meme au-dela de la pub', refs.join(',') === '30,60,15000,15500', refs);
  }

  console.log('\n3. Fenetre etroite : classement et resume visibles');
  {
    const p = page({ etroit: true });
    await sleep(1500);
    verifie('classement juste au-dessus des suggestions, sous la video', p.ou('yttools-rank-card') === 'suite avant related', p.ou('yttools-rank-card'));
    await p.copier();
    await sleep(700);
    p.clic(p.doc.querySelector('.yttools-ai-btn'));
    await sleep(700);
    const c = p.doc.getElementById('yttools-summary-card');
    verifie('resume tout en haut, juste sous le lecteur', c && c.parentElement.id === 'below' && !c.previousElementSibling, p.ou('yttools-summary-card'));
    verifie('rien dans la colonne cachee', !p.doc.querySelector('#secondary [id^="yttools-"]'));

    p.basculer(false);
    await sleep(1400);
    verifie('fenetre elargie : le resume revient en tete de la colonne de droite', c.isConnected && c.parentElement.id === 'secondary-inner' && !c.previousElementSibling, p.ou('yttools-summary-card'));
  }

  console.log('\n4. Fenetre large, puis retrecie');
  {
    const p = page();
    await sleep(1500);
    verifie('large : au-dessus des suggestions, a droite', p.ou('yttools-rank-card') === 'secondary-inner avant related', p.ou('yttools-rank-card'));
    const avant = p.doc.getElementById('yttools-rank-card');
    p.basculer(true);
    await sleep(1400);
    verifie('retrecie : il suit les suggestions', p.ou('yttools-rank-card') === 'suite avant related', p.ou('yttools-rank-card'));
    verifie('deplace, pas reconstruit (aucun nouveau calcul)', p.doc.getElementById('yttools-rank-card') === avant);
    p.basculer(false);
    await sleep(1400);
    verifie('elargie : il revient a droite', p.ou('yttools-rank-card') === 'secondary-inner avant related', p.ou('yttools-rank-card'));
  }

  console.log('\n5. Le panneau ouvert pour lire la transcription est referme');
  {
    const p = page();
    await sleep(900);
    const t = await p.copier();
    verifie('transcription lue dans « Dans cette vidéo »', t && t.rows.length === 9, t && t.rows.length);
    verifie('c’est CE panneau qui est referme', p.fermes.join(',') === 'nouveau' && /HIDDEN/.test(p.nouveau.getAttribute('visibility')), p.fermes);

    const q = page();
    await sleep(900);
    q.nouveau.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED');   // ouvert par l'utilisateur
    await q.copier();
    verifie('deja ouvert par l’utilisateur : laisse ouvert', q.fermes.length === 0 && /EXPANDED/.test(q.nouveau.getAttribute('visibility')), q.fermes);
  }

  console.log('\n6. Le pont publie la duree declaree par YouTube');
  {
    const dom = new JSDOM('<!doctype html><body><ytd-watch-flexy></ytd-watch-flexy></body>', { url: 'https://www.youtube.com/live/' + ID, runScripts: 'outside-only' });
    dom.window.document.querySelector('ytd-watch-flexy').playerData = { videoDetails: { videoId: ID, lengthSeconds: '15550', viewCount: '3' } };
    dom.window.eval(lire('rank-bridge.js'));
    const d = JSON.parse(dom.window.document.documentElement.getAttribute('data-yttools-rank-src') || 'null');
    verifie('en secondes, y compris sur /live/…', d && d.id === ID && d.duree === 15550, d);
  }

  console.log('\n' + (echecs ? echecs + ' ECHEC(S)' : 'tout passe'));
  process.exit(echecs ? 1 : 0);
})();
