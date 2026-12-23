// Lecture des infos (titre, artiste, album) dans les fichiers MP3, FLAC et M4A.

const bytes = async (file, from, to) => new Uint8Array(await file.slice(from, to).arrayBuffer());
const ascii = (b, from, len) => String.fromCharCode(...b.subarray(from, from + len));
const u32 = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const u32le = (b, i) => ((b[i + 3] << 24) | (b[i + 2] << 16) | (b[i + 1] << 8) | b[i]) >>> 0;
const u24 = (b, i) => (b[i] << 16) | (b[i + 1] << 8) | b[i + 2];
const syncsafe = (b, i) => (b[i] << 21) | (b[i + 1] << 14) | (b[i + 2] << 7) | b[i + 3];
const utf8 = b => new TextDecoder().decode(b);

function id3Text(b) {
  let enc = ['windows-1252', 'utf-16le', 'utf-16be', 'utf-8'][b[0]] || 'utf-8';
  let data = b.subarray(1);
  if (b[0] === 1) {
    if (data[0] === 0xfe && data[1] === 0xff) enc = 'utf-16be';
  }
  return new TextDecoder(enc).decode(data).replace(/^\uFEFF/, '').replace(/\0+$/, '').replace(/\0+/g, ', ').trim();
}

const unsync = b => {
  const out = new Uint8Array(b.length);
  let n = 0;
  for (let i = 0; i < b.length; i++) {
    out[n++] = b[i];
    if (b[i] === 0xff && b[i + 1] === 0) i++;
  }
  return out.subarray(0, n);
};

async function id3(file, head) {
  const v = head[3];
  let b = await bytes(file, 10, 10 + syncsafe(head, 6));
  if (head[5] & 0x80 && v < 4) b = unsync(b);
  const out = {};
  const v22 = v === 2, hl = v22 ? 6 : 10;
  let i = 0;
  if (head[5] & 0x40 && !v22) i = v === 4 ? syncsafe(b, 0) : u32(b, 0) + 4;
  while (i + hl < b.length && b[i]) {
    const id = ascii(b, i, v22 ? 3 : 4);
    const size = v22 ? u24(b, i + 3) : v === 4 ? syncsafe(b, i + 4) : u32(b, i + 4);
    if (!size) { i += hl; continue; }
    let d = b.subarray(i + hl, i + hl + size);
    if (v === 4) {
      const flags = b[i + 9];
      if (flags & 1) d = d.subarray(4);
      if (flags & 2) d = unsync(d);
    }
    if (id === 'TIT2' || id === 'TT2') out.title = id3Text(d);
    else if (id === 'TPE1' || id === 'TP1') out.artist = id3Text(d);
    else if (id === 'TALB' || id === 'TAL') out.album = id3Text(d);
    i += hl + size;
  }
  return out;
}

async function flac(file) {
  const out = {};
  let pos = 4, last = false;
  while (!last && pos < file.size) {
    const h = await bytes(file, pos, pos + 4);
    if (h.length < 4) break;
    last = !!(h[0] & 0x80);
    const type = h[0] & 0x7f, len = u24(h, 1);
    pos += 4;
    if (type === 4) {
      const b = await bytes(file, pos, pos + len);
      let i = 4 + u32le(b, 0);
      let n = u32le(b, i);
      i += 4;
      while (n-- && i + 4 <= b.length) {
        const l = u32le(b, i);
        const [k, ...rest] = utf8(b.subarray(i + 4, i + 4 + l)).split('=');
        const val = rest.join('=').trim(), key = k.toLowerCase();
        if (['title', 'artist', 'album'].includes(key)) out[key] = out[key] ? out[key] + ', ' + val : val;
        i += 4 + l;
      }
    }
    pos += len;
  }
  return out;
}

function atom(b, name, from = 0, to = b.length) {
  for (let i = from; i + 8 <= to;) {
    const size = u32(b, i);
    if (size < 8) return null;
    if (ascii(b, i + 4, 4) === name) return [i + 8, Math.min(i + size, to)];
    i += size;
  }
  return null;
}

async function mp4(file) {
  let pos = 0, moov;
  while (pos + 8 <= file.size) {
    const h = await bytes(file, pos, pos + 16);
    let size = u32(h, 0);
    if (size === 1) size = u32(h, 8) * 2 ** 32 + u32(h, 12);
    if (size === 0) size = file.size - pos;
    if (size < 8) break;
    if (ascii(h, 4, 4) === 'moov') { moov = await bytes(file, pos + 8, pos + size); break; }
    pos += size;
  }
  if (!moov) return {};
  let r = atom(moov, 'udta');
  r = r && atom(moov, 'meta', ...r);
  r = r && atom(moov, 'ilst', r[0] + 4, r[1]);
  if (!r) return {};
  const get = name => {
    const a = atom(moov, name, ...r), d = a && atom(moov, 'data', ...a);
    return d && moov.subarray(d[0] + 8, d[1]);
  };
  const text = name => { const d = get(name); return d ? utf8(d).trim() : ''; };
  return {
    title: text('\xa9nam'), artist: text('\xa9ART'), album: text('\xa9alb')
  };
}

export async function readTags(file) {
  let tags = {};
  try {
    const h = await bytes(file, 0, 12);
    if (ascii(h, 0, 3) === 'ID3') tags = await id3(file, h);
    else if (ascii(h, 0, 4) === 'fLaC') tags = await flac(file);
    else if (ascii(h, 4, 4) === 'ftyp') tags = await mp4(file);
  } catch (e) {
    console.warn('Infos illisibles', file.name, e);
  }
  // Sans infos dans le fichier : « 03 - Artiste - Titre.mp3 »
  if (!tags.title) {
    const parts = file.name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').split(/\s+-\s+/);
    if (parts.length > 1 && /^\d{1,3}$/.test(parts[0])) parts.shift();
    if (parts.length > 1 && !tags.artist) tags.artist = parts.shift().trim();
    tags.title = parts.join(' - ').trim() || file.name;
  }
  return tags;
}
