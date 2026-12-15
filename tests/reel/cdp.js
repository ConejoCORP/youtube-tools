'use strict';

/*
 * Petit pilote de Chrome (CDP par pipe) : un Chrome a part, profil jetable,
 * sans compte, avec l'extension chargee depuis un dossier
 * (Extensions.loadUnpacked ; --load-extension n'existe plus dans Chrome).
 * Sert aux essais de bout en bout (parcours.js). Aucune dependance.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function lancer({ ext, taille = '1500,950', fenetre = false, args = [] } = {}) {
  const profil = fs.mkdtempSync(path.join(os.tmpdir(), 'yttools-e2e-'));
  const proc = spawn(CHROME, [
    ...(fenetre ? [] : ['--headless=new']),
    '--remote-debugging-pipe', '--enable-unsafe-extension-debugging',
    `--user-data-dir=${profil}`, '--no-first-run', '--no-default-browser-check',
    '--mute-audio', `--window-size=${taille}`, '--lang=fr',
    // Fenetre visible : Windows cesse de dessiner une fenetre recouverte
    // (images et icones jamais chargees). On la garde active.
    ...(fenetre ? ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-features=CalculateNativeWinOcclusion'] : []),
    ...args, 'about:blank'
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });

  const ecrire = proc.stdio[3];
  const lire = proc.stdio[4];
  let n = 0;
  let tampon = '';
  const attente = new Map();
  const ecouteurs = new Set();
  lire.setEncoding('utf8');
  lire.on('data', (t) => {
    tampon += t;
    let i;
    while ((i = tampon.indexOf('\0')) >= 0) {
      const m = JSON.parse(tampon.slice(0, i));
      tampon = tampon.slice(i + 1);
      if (m.id && attente.has(m.id)) {
        const { ok, ko } = attente.get(m.id);
        attente.delete(m.id);
        if (m.error) ko(new Error(m.error.message)); else ok(m.result);
      } else for (const f of ecouteurs) f(m);
    }
  });
  const envoyer = (method, params = {}, sessionId) => new Promise((ok, ko) => {
    const id = ++n;
    attente.set(id, { ok, ko });
    ecrire.write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    setTimeout(() => { if (attente.delete(id)) ko(new Error('delai : ' + method)); }, 45000);
  });

  let extId = null;
  if (ext) extId = (await envoyer('Extensions.loadUnpacked', { path: ext })).id;

  async function onglet(url, { avant } = {}) {
    const { targetId } = await envoyer('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await envoyer('Target.attachToTarget', { targetId, flatten: true });
    const s = (m, p) => envoyer(m, p, sessionId);
    const journal = [];
    const mondes = new Map();
    ecouteurs.add((m) => {
      if (m.sessionId !== sessionId) return;
      if (m.method === 'Runtime.consoleAPICalled') journal.push(m.params.type + ': ' + m.params.args.map((a) => a.value || a.description || '').join(' '));
      if (m.method === 'Runtime.executionContextsCleared') mondes.clear();
      if (m.method === 'Runtime.executionContextCreated' && m.params.context.auxData && m.params.context.auxData.type === 'isolated') mondes.set(m.params.context.id, m.params.context);
      if (m.method === 'Runtime.exceptionThrown') journal.push('EXCEPTION: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    });
    await s('Page.enable');
    await s('Runtime.enable');
    if (avant) await s('Page.addScriptToEvaluateOnNewDocument', { source: avant });
    const val = async (expression) => {
      const r = await s('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    // Evalue dans le monde isole de l'extension (window.__yttools).
    const dansExt = async (expression) => {
      const c = [...mondes.values()].reverse().find((x) => x.origin === 'chrome-extension://' + extId);
      if (!c) return 'PAS DE MONDE';
      const r = await s('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, contextId: c.id });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    const aller = (u) => s('Page.navigate', { url: u });
    const image = async (fichier) => {
      const r = await s('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(fichier, Buffer.from(r.data, 'base64'));
    };
    if (url) await aller(url);
    return { s, val, dansExt, aller, image, journal, targetId, fermer: () => envoyer('Target.closeTarget', { targetId }) };
  }

  async function fermer() {
    try { await envoyer('Browser.close'); } catch { /* deja ferme */ }
    await sleep(1500);
    try { proc.kill(); } catch { /* deja ferme */ }
    try { fs.rmSync(profil, { recursive: true, force: true }); } catch { /* fichiers encore tenus */ }
  }
  return { envoyer, onglet, fermer, extId };
}

module.exports = { lancer, sleep };
