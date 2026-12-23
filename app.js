import { readTags } from './tags.js';

const $ = id => document.getElementById(id);
const audio = $('audio'), media = navigator.mediaSession;

/* Stockage sur le téléphone */
const db = await new Promise((ok, ko) => {
  const r = indexedDB.open('ma-musique', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('tracks', { keyPath: 'id' });
    r.result.createObjectStore('files');
  };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => ko(r.error);
});
const lire = r => new Promise((ok, ko) => { r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
const fichier = id => lire(db.transaction('files').objectStore('files').get(id));
const ecrire = fn => new Promise((ok, ko) => {
  const t = db.transaction(['tracks', 'files'], 'readwrite');
  t.oncomplete = ok;
  t.onerror = t.onabort = () => ko(t.error);
  fn(t.objectStore('tracks'), t.objectStore('files'));
});
const titres = new Map((await lire(db.transaction('tracks').objectStore('tracks').getAll())).map(t => [t.id, t]));

/* Message en bas, avec « Annuler » après une suppression */
let minuteur;
function dire(texte, { fixe, annuler } = {}) {
  clearTimeout(minuteur);
  $('message').hidden = false;
  $('message').firstChild.textContent = texte;
  $('annuler').hidden = !annuler;
  $('annuler').onclick = annuler || null;
  if (!fixe) minuteur = setTimeout(() => $('message').hidden = true, 6000);
}

/* Liste */
const ordre = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' }).compare;
function afficher() {
  const n = titres.size;
  $('nombre').textContent = n ? `${n} titre${n > 1 ? 's' : ''}` : '';
  $('aleatoire').disabled = !n;
  if (!n) {
    const p = document.createElement('p');
    p.className = 'vide';
    p.textContent = 'Touche « Ajouter » et choisis tes morceaux, par exemple dans ton cloud. Ils sont copiés ici et se lisent sans réseau.';
    return $('liste').replaceChildren(p);
  }
  $('liste').replaceChildren(...[...titres.values()].sort((a, b) => ordre(a.title, b.title)).map(t => {
    const ligne = document.createElement('div'), jouer = document.createElement('button'), suppr = document.createElement('button');
    const b = document.createElement('b'), s = document.createElement('small');
    ligne.className = 'ligne';
    ligne.dataset.id = t.id;
    jouer.className = 'texte';
    b.textContent = t.title;
    s.textContent = t.artist;
    jouer.append(b, s);
    jouer.onclick = () => demarrer(t.id);
    suppr.className = 'suppr';
    suppr.textContent = '×';
    suppr.setAttribute('aria-label', 'Supprimer ' + t.title);
    suppr.onclick = () => supprimer(t);
    ligne.append(jouer, suppr);
    return ligne;
  }));
  marquer();
}
function marquer() {
  for (const l of document.querySelectorAll('.ligne')) l.classList.toggle('choisi', l.dataset.id === file[pos]);
}

/* Lecture, toujours aléatoire : chaque titre passe une fois, puis on remélange */
let file = [], pos = 0, url = null, jeton = 0;
function melanger(ids) {
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  return ids;
}
function demarrer(id) {
  file = melanger([...titres.keys()].filter(x => x !== id));
  if (id) file.unshift(id);
  pos = 0;
  charger();
}
function suivant() {
  if (!file.length) return;
  if (++pos >= file.length) {
    const dernier = file.at(-1);
    melanger(file);
    if (file.length > 1 && file[0] === dernier) file.push(file.shift());
    pos = 0;
  }
  charger();
}
function precedent() {
  if (audio.currentTime > 3 || !pos) audio.currentTime = 0;
  else { pos--; charger(); }
}
async function charger(jouer = true) {
  const t = titres.get(file[pos]), j = ++jeton;
  if (!t) return arreter();
  $('lecteur').hidden = false;
  $('titre').textContent = t.title;
  $('artiste').textContent = t.artist;
  marquer();
  const blob = await fichier(t.id);
  if (j !== jeton) return;
  if (url) URL.revokeObjectURL(url);
  audio.src = url = URL.createObjectURL(blob);
  if (media) media.metadata = new MediaMetadata({
    title: t.title, artist: t.artist, album: t.album,
    artwork: [{ src: new URL('icon-512.png', location).href, sizes: '512x512', type: 'image/png' }]
  });
  if (jouer) audio.play().catch(e => { if (e.name !== 'AbortError') dire('Lecture impossible : ' + t.title); });
}
function arreter() {
  jeton++;
  file = []; pos = 0;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  $('lecteur').hidden = true;
  if (media) media.metadata = null;
}
function etat() {
  $('pause').textContent = audio.paused ? 'Lire' : 'Pause';
  if (media) media.playbackState = audio.paused ? 'paused' : 'playing';
}
audio.onplay = etat;
audio.onpause = etat;
audio.onended = suivant;
audio.ontimeupdate = () => {
  const d = audio.duration;
  if (!d || !isFinite(d)) return;
  $('avance').style.transform = `scaleX(${audio.currentTime / d})`;
  media?.setPositionState?.({ duration: d, position: Math.min(audio.currentTime, d), playbackRate: 1 });
};
$('aleatoire').onclick = () => demarrer();
$('suivant').onclick = suivant;
$('pause').onclick = () => audio.paused ? audio.play().catch(() => {}) : audio.pause();

// Écran verrouillé et casque
for (const [a, f] of Object.entries({
  play: () => audio.play(), pause: () => audio.pause(), nexttrack: suivant, previoustrack: precedent,
  seekto: e => { audio.currentTime = e.seekTime; }
})) try { media?.setActionHandler(a, f); } catch {}

/* Supprimer */
async function supprimer(t) {
  const blob = await fichier(t.id);
  await ecrire((a, b) => { a.delete(t.id); b.delete(t.id); });
  titres.delete(t.id);
  const i = file.indexOf(t.id);
  if (i >= 0) {
    const enCours = i === pos, jouait = !audio.paused;
    file.splice(i, 1);
    if (i < pos) pos--;
    if (pos >= file.length) pos = 0;
    if (enCours) charger(jouait);
  }
  afficher();
  dire(`« ${t.title} » supprimé`, { annuler: async () => {
    $('message').hidden = true;
    await garder(t, blob);
    afficher();
  } });
}

/* Ajouter */
async function garder(t, blob) {
  await ecrire((a, b) => { a.put(t); b.put(blob, t.id); });
  titres.set(t.id, t);
  if (file.length) file.splice(pos + 1 + Math.floor(Math.random() * (file.length - pos)), 0, t.id);
}
function lisible(blob) {
  return new Promise(ok => {
    const a = new Audio(), u = URL.createObjectURL(blob);
    const fin = v => { clearTimeout(m); URL.revokeObjectURL(u); ok(v); };
    const m = setTimeout(() => fin(true), 8000);
    a.onloadedmetadata = () => fin(true);
    a.onerror = () => fin(false);
    a.preload = 'metadata';
    a.src = u;
  });
}
$('ajouter').onclick = () => $('fichiers').click();
$('fichiers').onchange = async e => {
  const choix = [...e.target.files];
  if (!choix.length) return;
  $('ajouter').disabled = true;
  navigator.storage?.persist?.();
  const cle = (nom, taille) => nom + '|' + taille;
  const connus = new Set([...titres.values()].map(t => cle(t.fileName, t.size)));
  const rates = [];
  let n = 0, doublons = 0, plein = false;
  for (const [i, f] of choix.entries()) {
    dire(`Copie ${i + 1} sur ${choix.length}`, { fixe: true });
    if (connus.has(cle(f.name, f.size))) { doublons++; continue; }
    try {
      const blob = new Blob([await f.arrayBuffer()], { type: f.type });
      if (!await lisible(blob)) throw new Error('format non lu');
      const tags = await readTags(new File([blob], f.name));
      await garder({ id: crypto.randomUUID(), title: tags.title, artist: tags.artist || '', album: tags.album || '', fileName: f.name, size: f.size }, blob);
      connus.add(cle(f.name, f.size));
      n++;
    } catch (err) {
      console.warn(f.name, err);
      if (err?.name === 'QuotaExceededError') { plein = true; break; }
      rates.push(f.name);
    }
  }
  e.target.value = '';
  $('ajouter').disabled = false;
  afficher();
  const m = [n ? `${n} titre${n > 1 ? 's ajoutés' : ' ajouté'}` : 'Aucun nouveau titre'];
  if (doublons) m.push(`${doublons} déjà là`);
  if (rates.length) m.push('illisible : ' + rates.slice(0, 3).join(', ') + (rates.length > 3 ? '…' : ''));
  if (plein) m.push('plus assez de place');
  dire(m.join(', '));
};

afficher();
navigator.serviceWorker?.register('sw.js');
