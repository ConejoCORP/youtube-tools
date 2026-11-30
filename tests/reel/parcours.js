'use strict';

/*
 * Essais de bout en bout sur le VRAI YouTube : le bouton de transcription
 * est-il la, visible et cliquable, quelle que soit la facon d'arriver sur une
 * video ?
 *
 *   node parcours.js                  tous les parcours
 *   node parcours.js A,C              seulement ceux-la
 *   node parcours.js A,C <dossier>    une autre copie de l'extension
 *
 * A lancer A LA MAIN, et peu souvent : chaque parcours ouvre de vraies pages
 * (run.js ne le lance pas). Chrome a part, sans compte, cookies refuses. Si
 * YouTube demande une verification, on s'arrete la.
 */

const { lancer, sleep } = require('./cdp');
const EXT = process.argv[3] || require('path').join(__dirname, '..', '..', 'youtube-tools');
const CHOIX = (process.argv[2] || '').split(',').filter(Boolean);

const ETAT = `(() => {
  const chemin = (el) => { const p=[]; for (let e=el; e && e!==document.body && p.length<5; e=e.parentElement) p.unshift(e.tagName.toLowerCase()+(e.id?'#'+e.id:'')); return p.join('>'); };
  const tous = document.querySelectorAll('[id="yttools-transcript-btn"]');
  const b = tous[0];
  const r = b && b.getBoundingClientRect();
  const meta = b && b.closest('ytd-watch-metadata');
  const vis = (id) => { const e = document.getElementById(id); return !e ? 'absent' : e.getClientRects().length ? 'visible' : 'INVISIBLE'; };
  let dessus = null;
  if (r && r.width) { b.scrollIntoView({ block: 'center' }); const q = b.getBoundingClientRect(); const e = document.elementFromPoint(q.x + q.width/2, q.y + q.height/2); dessus = !!e && b.contains(e); if (!dessus && e) dessus = chemin(e); }
  return { url: location.pathname + location.search.slice(0, 16), titre: document.title.slice(0, 30), nb: tous.length, ou: b ? chemin(b.parentElement) : null,
    ok: !!(r && r.width >= 30 && meta && !b.closest('[hidden]')), cliquable: dessus, dansEcran: !!(r && r.right <= innerWidth && r.left >= 0),
    rang: vis('yttools-rank-card'), tags: vis('yttools-tags-card') };
})()`;

const PREMIER = `(() => { const c = [...document.querySelectorAll('ytd-video-renderer a#video-title, ytd-playlist-video-renderer a#video-title, a#video-title-link, ytd-rich-item-renderer a[href*="/watch"], yt-lockup-view-model a[href*="/watch"], a[href*="/watch?v="]')].filter(a => a.getClientRects().length && !a.closest('[hidden]') && !a.closest('ytd-watch-metadata, ytd-ad-slot-renderer')); return c; })()`;
const cliquer = (n = 0) => `(() => { const c = ${PREMIER}; const a = c[${n}]; if (!a) return null; a.click(); return a.getAttribute('href').slice(0, 24); })()`;

(async () => {
  const nav = await lancer({ ext: EXT });
  const bilan = [];

  // Cookies : toujours « Tout refuser », sur la page a part comme dans la fenetre.
  let fait = false;
  async function refuser(o) {
    if (fait) return;
    for (let i = 0; i < 12; i++) {
      const r = await o.val(`(() => { const b = [...document.querySelectorAll('button, input[type=submit]')].find(x => /tout refuser|refuser l|reject all/i.test((x.getAttribute('aria-label') || '') + ' ' + (x.value || '') + ' ' + x.textContent)); if (b) { b.click(); return location.hostname; } return ''; })()`);
      if (r) { fait = true; console.log('  cookies refuses sur ' + r); await sleep(5000); return; }
      await sleep(600);
    }
  }
  // Attend que le bouton soit bien la, puis verifie qu'il y RESTE.
  async function verifier(nom, o, max = 14000) {
    const t0 = Date.now();
    let e = null; let t = null;
    while (Date.now() - t0 < max) {
      e = await o.val(ETAT);
      if (e.ok) { t = Date.now() - t0; break; }
      await sleep(250);
    }
    await sleep(3500);
    e = await o.val(ETAT);
    const bon = e.ok && e.nb === 1 && e.cliquable === true && e.dansEcran;
    bilan.push(bon);
    console.log((bon ? 'OK    ' : 'ECHEC ') + nom + (t !== null ? `  (${(t / 1000).toFixed(1)} s)` : '') + '  ' + JSON.stringify(e));
    const exc = o.journal.filter((l) => /EXCEPTION/.test(l) && /chrome-extension/.test(l));
    if (exc.length) console.log('   !!', exc[0].slice(0, 200));
    return bon;
  }
  // Clique vraiment sur le bouton et lit ce que l'extension a recupere.
  async function transcrire(nom, o) {
    await o.val(`document.getElementById('yttools-transcript-btn').scrollIntoView({ block: 'center' })`);
    await sleep(300);
    const p = await o.val(`(() => { const r = document.getElementById('yttools-transcript-btn').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    for (const type of ['mousePressed', 'mouseReleased']) await o.s('Input.dispatchMouseEvent', { type, x: p[0], y: p[1], button: 'left', clickCount: 1 });
    let r = null;
    for (let i = 0; i < 60; i++) {
      await sleep(500);
      const etat = await o.val(`(document.getElementById('yttools-transcript-btn') || { dataset: {} }).dataset.state + ' ' + ((document.querySelector('#yttools-transcript-btn .yttools-tr-label') || {}).textContent || '')`);
      r = await o.dansExt(`(() => { const t = window.__yttools && window.__yttools.lastTranscript; return t ? JSON.stringify({ id: t.id, lignes: t.rows.length, titre: t.meta.titre, chaine: t.meta.chaine, vues: t.meta.vues_num, date: t.meta.date_iso, likes: t.meta.likes, duree: t.meta.duree }) : ''; })()`);
      if (r || /^ko/.test(etat)) { console.log('   ' + nom + ' : ' + etat + ' ' + (r || '(rien)')); return; }
    }
    console.log('   ' + nom + ' : rien apres 30 s');
  }
  async function ouvrir(url, opts = {}) {
    const o = await nav.onglet(null, {});
    if (opts.reseau) { await o.s('Network.enable'); await o.s('Network.emulateNetworkConditions', { offline: false, latency: 400, downloadThroughput: 200 * 1024, uploadThroughput: 100 * 1024 }); }
    if (opts.largeur) await o.s('Emulation.setDeviceMetricsOverride', { width: opts.largeur, height: 900, deviceScaleFactor: 1, mobile: false });
    if (opts.cpu) await o.s('Emulation.setCPUThrottlingRate', { rate: opts.cpu });
    await o.aller(url);
    await sleep(opts.attente || 5500);
    return o;
  }
  const clic = async (o, n) => { console.log('  avant :', await o.val(`[...document.querySelectorAll('ytd-page-manager > *')].map(p => p.tagName.toLowerCase() + (p.hasAttribute('hidden') ? '(cachee)' : '') + ':' + p.querySelectorAll('#top-level-buttons-computed').length).join(' ')`)); for (let i = 0; i < 20; i++) { const h = await o.val(cliquer(n)); if (h) return h; await sleep(500); } return null; };

  const S = {
    async A() { // recherche -> video, puis retour, puis une autre video, puis video -> video
      const o = await ouvrir('https://www.youtube.com/results?search_query=blender+tutorial');
      await refuser(o);
      console.log('  clic', await clic(o, 0));
      await verifier('A1 recherche -> 1re video de l’onglet', o);
      await transcrire('transcription', o);
      await o.val('history.back()'); await sleep(4000);
      const reste = await o.val(`document.querySelectorAll('#yttools-transcript-btn').length`);
      console.log('  de retour sur la recherche, boutons restants :', reste);
      console.log('  clic', await clic(o, 2));
      await verifier('A2 retour a la recherche -> autre video', o);
      console.log('  clic', await o.val(`(() => { const a = [...document.querySelectorAll('ytd-watch-flexy #secondary a[href*="/watch?v="]')].find(a => a.getClientRects().length); if (!a) return null; a.click(); return a.getAttribute('href').slice(0, 24); })()`));
      await verifier('A3 video -> video suggeree', o);
      await o.val('history.back()'); await sleep(1500);
      await verifier('A4 bouton Precedent du navigateur', o);
      await o.fermer();
    },
    async B() {
      const o = await ouvrir('https://www.youtube.com/@blenderguru/videos');
      await refuser(o);
      console.log('  clic', await clic(o, 0));
      await verifier('B  page d’une chaine -> 1re video', o);
      await o.fermer();
    },
    async C() {
      const o = await ouvrir('https://www.youtube.com/playlist?list=PLjEaoINr3zgEPv5y--4MKpciLaoQYZB1Z');
      await refuser(o);
      console.log('  clic', await clic(o, 0));
      await verifier('C  playlist -> 1re video', o);
      await transcrire('transcription', o);
      await o.fermer();
    },
    async D() {
      const o = await ouvrir('https://www.youtube.com/watch?v=z-Xl9tGqH14', { attente: 500 });
      await verifier('D  arrivee directe sur une video', o);
      await o.fermer();
    },
    async E() {
      const o = await ouvrir('https://www.youtube.com/gaming');
      await refuser(o);
      console.log('  clic', await clic(o, 0));
      await verifier('E  page Jeux -> 1re video', o);
      await o.fermer();
    },
    async F() { // machine et reseau lents
      const o = await ouvrir('https://www.youtube.com/results?search_query=minecraft+survie', { reseau: true, cpu: 4, attente: 22000 });
      await refuser(o);
      console.log('  clic', await clic(o, 0));
      await verifier('F  reseau et processeur lents : recherche -> 1re video', o, 45000);
      await o.fermer();
    },
    async G() { // clic tres tot, pendant que la page d'avant charge encore
      const o = await ouvrir('https://www.youtube.com/results?search_query=recette+crepes', { attente: 900 });
      console.log('  clic', await clic(o, 0));
      await verifier('G  clic immediat, page encore en chargement', o);
      await o.fermer();
    },
    async H() {
      const o = await ouvrir('https://www.youtube.com/results?search_query=piano+tutoriel', { largeur: 720 });
      await refuser(o);
      console.log('  clic', await clic(o, 0));
      await verifier('H  fenetre etroite (720 px)', o);
      await o.fermer();
    },
    async I() {
      const o = await ouvrir('https://www.youtube.com/live/jfKfPfyJRdk', { attente: 5000 });
      await refuser(o);
      console.log('  adresse', await o.val('location.href'));
      await verifier('I  adresse /live/…', o);
      await o.fermer();
    },
    async K() {
      for (const [q, n] of [['minecraft', 1], ['tuto+photoshop', 4], ['actualite', 2], ['documentaire+animaux', 6], ['gta+6', 3]]) {
        const o = await ouvrir('https://www.youtube.com/results?search_query=' + q, { attente: 4000 });
        await refuser(o);
        console.log('  clic', await clic(o, n));
        await verifier('K  onglet neuf, recherche « ' + q + ' », video n° ' + (n + 1), o);
        await o.fermer();
      }
    },
    async J() { // la video demarre en arriere-plan, puis on revient sur l'onglet
      const o = await ouvrir('https://www.youtube.com/results?search_query=guitare+debutant');
      await refuser(o);
      console.log('  clic', await clic(o, 0));
      await sleep(150);
      await o.val(`document.querySelectorAll('ytd-watch-flexy #actions > #yttools-transcript-btn').forEach(b => b.remove())`);
      await verifier('J  bouton retire par la page : il revient', o);
      await o.fermer();
    }
  };
  try {
    for (const k of Object.keys(S)) if (!CHOIX.length || CHOIX.includes(k)) { try { await S[k](); } catch (e) { bilan.push(false); console.log('ERREUR ' + k + ' ' + e.message); } }
  } finally { await nav.fermer(); }
  console.log('\n' + bilan.filter(Boolean).length + ' / ' + bilan.length + ' bons');
  process.exit(bilan.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error('ERREUR', e.message); process.exit(1); });
