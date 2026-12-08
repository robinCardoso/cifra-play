/**
 * Utilidades de acordes do Cifra&Play.
 *
 * Um acorde é: raiz (A-G, com # ou b), seguido de qualidade/extensões
 * comuns (m, maj, min, dim, aug, sus, add, números, +, -, °, ø, parênteses)
 * e, opcionalmente, um baixo após barra (ex.: G/B).
 *
 * Exemplos válidos: C, Am7, G7, Bb, F#sus4, C#m7(b5), Bbm7b5, G/B, D9(11)
 * Exemplos inválidos (rótulos de seção ou palavras): Intro, Refrão, Coro, Amor, Bis
 */

const CHORD_SOURCE =
  '[A-G](?:#|b)?(?:maj|min|m|M|dim|aug|sus|add|°|ø|\\+|-|\\d|\\(|\\)|b|#)*(?:\\/[A-G](?:#|b)?)?';

const CHORD_TOKEN_RE = new RegExp(`^${CHORD_SOURCE}$`);

/** Verdadeiro se o texto (sem colchetes) inteiro for um acorde válido. */
export function isChordToken(text) {
  return CHORD_TOKEN_RE.test(String(text ?? '').trim());
}

/** Raiz + menor/maior de um acorde, para sugerir tom: "Am7" -> "Am", "D7" -> "D", "G/B" -> "G". */
export function chordToSongKey(chord) {
  const match = String(chord ?? '').match(/^([A-G](?:#|b)?)(m(?!aj))?/);
  return match ? `${match[1]}${match[2] ?? ''}` : '';
}

/** Regex (com grupo de captura) para acordes entre colchetes no texto: [Am7] */
export const BRACKET_CHORD_RE = /\[([^\]\s]+)\]/g;

/** Regex para acordes em negrito vindos do Markdown do Cifra Club: **Am7** */
export const BOLD_CHORD_RE = new RegExp(`\\*\\*(${CHORD_SOURCE})\\*\\*`, 'g');

export { CHORD_SOURCE };

// ── Transposição ────────────────────────────────────────────────

const NOTE_INDEX = {
  C: 0, 'B#': 0,
  'C#': 1, Db: 1,
  D: 2,
  'D#': 3, Eb: 3,
  E: 4, Fb: 4,
  F: 5, 'E#': 5,
  'F#': 6, Gb: 6,
  G: 7,
  'G#': 8, Ab: 8,
  A: 9,
  'A#': 10, Bb: 10,
  B: 11, Cb: 11,
};

const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

/** Tons que se escrevem com bemol (o restante usa sustenido). */
const FLAT_KEYS = new Set([
  'F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb',
  'Dm', 'Gm', 'Cm', 'Fm', 'Bbm', 'Ebm',
]);

/** Separa raiz, qualidade e baixo: "Bbm7b5" -> { root: "Bb", quality: "m7b5", bass: "" }. */
export function parseChord(token) {
  const match = String(token ?? '').trim().match(/^([A-G](?:#|b)?)(.*?)(?:\/([A-G](?:#|b)?))?$/);
  if (!match) return null;
  return { root: match[1], quality: match[2] ?? '', bass: match[3] ?? '' };
}

/** Índice cromático (0-11) de uma nota, ou -1 se desconhecida. */
function noteIndex(name) {
  return name in NOTE_INDEX ? NOTE_INDEX[name] : -1;
}

/** Semitons de deslocamento entre a raiz de dois tons: ("E", "G") -> 3. */
export function semitonesBetween(fromKey, toKey) {
  const from = noteIndex(parseChord(fromKey)?.root ?? '');
  const to = noteIndex(parseChord(toKey)?.root ?? '');
  if (from < 0 || to < 0) return 0;
  return ((to - from) % 12 + 12) % 12;
}

/** Usa bemóis quando o tom de destino os pede (F, Bb, Eb...). */
export function prefersFlats(targetKey) {
  return FLAT_KEYS.has(String(targetKey ?? '').trim());
}

/** Transpõe um acorde (ou tom) em N semitons. Mantém qualidade e baixo. */
export function transposeChordToken(token, semitones, useFlats = false) {
  const parsed = parseChord(token);
  if (!parsed || !isChordToken(token)) return token;

  const names = useFlats ? FLAT_NAMES : SHARP_NAMES;
  const shift = (note) => {
    const idx = noteIndex(note);
    if (idx < 0) return note;
    return names[((idx + semitones) % 12 + 12) % 12];
  };

  const root = shift(parsed.root);
  const bass = parsed.bass ? `/${shift(parsed.bass)}` : '';
  return `${root}${parsed.quality}${bass}`;
}

/** Transpõe todos os acordes entre colchetes de um texto. Seções como [Refrão] não mudam. */
export function transposeLyrics(text, semitones, useFlats = false) {
  if (!text || !semitones) return text ?? '';
  return text.replace(BRACKET_CHORD_RE, (whole, inner) =>
    isChordToken(inner) ? `[${transposeChordToken(inner, semitones, useFlats)}]` : whole
  );
}

/** Transpõe a letra do tom de origem para o tom de destino. */
export function transposeLyricsToKey(text, fromKey, toKey) {
  return transposeLyrics(text, semitonesBetween(fromKey, toKey), prefersFlats(toKey));
}

/**
 * Letra que deve ser exibida no palco: os acordes transpostos de `originalKey` para `key`.
 * O texto salvo nunca muda; a transposição é só de exibição.
 */
export function getPlayableLyrics(song) {
  const lyrics = song?.lyrics ?? '';
  const from = song?.originalKey;
  const to = song?.key;
  if (!from || !to || from === to) return lyrics;
  return transposeLyricsToKey(lyrics, from, to);
}

/**
 * Quebra uma linha com acordes em blocos: cada acorde inicia um bloco que segue até o próximo acorde.
 * "Fui cri[G]ado [D]x" -> [{chord:null,text:"Fui cri"},{chord:"G",text:"ado "},{chord:"D",text:"x"}]
 * Colchetes que não são acordes (ex.: [Refrão]) continuam como texto.
 */
export function splitChordSegments(line) {
  const segments = [];
  let current = { chord: null, text: '' };

  for (const part of String(line ?? '').split(/(\[[^\]]+\])/g)) {
    if (part === '') continue;
    const inner = part.slice(1, -1);
    if (/^\[[^\]]+\]$/.test(part) && isChordToken(inner)) {
      if (current.chord !== null || current.text !== '') segments.push(current);
      current = { chord: inner, text: '' };
    } else {
      current.text += part;
    }
  }

  if (current.chord !== null || current.text !== '') segments.push(current);
  return segments;
}

/** True se o texto do bloco é só espaço/traço (linha de intro), sem letra. */
function isChordSpacerText(text) {
  return !/[^\s\u00A0\-–—]/.test(String(text ?? ''));
}

/**
 * Texto sob o acorde na renderização.
 * No intro (`[B]  [F#]`) espaços normais colapsam e os nomes se sobrepõem —
 * troca por NBSP com largura mínima = nome do acorde + folga.
 */
export function chordSegmentDisplayText(chord, text) {
  const raw = text == null || text === '' ? '' : String(text);
  if (!isChordSpacerText(raw)) return raw || '\u00A0';
  // +2: folga entre acordes do intro (fontes proporcionais são mais largas que 1ch)
  const minLen = String(chord ?? '').length + 2;
  const cur = [...raw.replace(/\u00A0/g, ' ')].length;
  if (cur >= minLen) return raw.replace(/ /g, '\u00A0');
  return '\u00A0'.repeat(minLen);
}

/**
 * Estilo de fluxo para um bloco acorde+texto.
 * Intro (só espaços): inline-block + minWidth para não colar B em F#.
 * Verso com letra: inline, para a linha quebrar sem “degrau”.
 */
export function chordSegmentFlowStyle(chord, text) {
  const raw = text == null || text === '' ? '\u00A0' : String(text);
  if (!isChordSpacerText(raw)) return undefined;
  const minCh = String(chord ?? '').length + 2;
  return {
    display: 'inline-block',
    minWidth: `${minCh}ch`,
    verticalAlign: 'baseline',
  };
}

// ── Posicionamento de acordes dentro de uma linha ───────────────
// A posição de um acorde é o número de caracteres de letra (sem acordes) antes dele.
// Seções como [Refrão] não são acordes: contam como texto.

const CHORD_IN_LINE_RE = /\[([^\]\s]+)\]/g;

/** Acordes da linha, na ordem em que aparecem, com a posição (offset) na letra. */
export function getChordPlacements(line) {
  const placements = [];
  let plain = 0;
  let last = 0;
  for (const m of String(line ?? '').matchAll(CHORD_IN_LINE_RE)) {
    if (!isChordToken(m[1])) continue;
    plain += m.index - last;
    last = m.index + m[0].length;
    placements.push({ chord: m[1], offset: plain, start: m.index, end: last });
  }
  return placements;
}

/** Letra da linha sem os acordes. */
export function plainLyricLine(line) {
  const s = String(line ?? '');
  let out = '';
  let last = 0;
  for (const p of getChordPlacements(s)) {
    out += s.slice(last, p.start);
    last = p.end;
  }
  return out + s.slice(last);
}

/** Insere um acorde na posição (offset) da letra. Acima de um acorde existente nessa posição, fica antes dele. */
export function insertChordAt(line, offset, chord) {
  const s = String(line ?? '');
  const token = `[${chord}]`;
  const target = Math.max(0, offset | 0);
  let plain = 0;
  let i = 0;
  for (;;) {
    if (plain >= target) return s.slice(0, i) + token + s.slice(i);
    if (i >= s.length) return s + token;
    if (s[i] === '[') {
      const m = s.slice(i).match(/^\[([^\]\s]+)\]/);
      if (m && isChordToken(m[1])) {
        i += m[0].length;
        continue;
      }
    }
    plain += 1;
    i += 1;
  }
}

/** Remove o acorde de índice k (na ordem da linha). */
export function removeChordAt(line, k) {
  const s = String(line ?? '');
  const p = getChordPlacements(s)[k];
  if (!p) return s;
  return s.slice(0, p.start) + s.slice(p.end);
}

/** Troca o nome do acorde de índice k, mantendo a posição. */
export function renameChordAt(line, k, chord) {
  const s = String(line ?? '');
  const p = getChordPlacements(s)[k];
  if (!p) return s;
  return s.slice(0, p.start) + `[${chord}]` + s.slice(p.end);
}

/** Move o acorde de índice k para outra posição da letra. */
export function moveChord(line, k, newOffset) {
  const p = getChordPlacements(String(line ?? ''))[k];
  if (!p) return line;
  return insertChordAt(removeChordAt(line, k), newOffset, p.chord);
}

/** Índice do acorde com esse nome e posição, ou -1. */
export function findPlacementIndex(line, chord, offset) {
  return getChordPlacements(line).findIndex((p) => p.chord === chord && p.offset === offset);
}

/** Início de palavra mais próximo da posição (para encaixar o acorde na palavra). */
export function snapToWordStart(plain, offset) {
  const text = String(plain ?? '');
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i <= text.length; i++) {
    const isStart = i === 0 || (i < text.length && text[i] !== ' ' && text[i - 1] === ' ');
    if (!isStart) continue;
    const dist = Math.abs(i - offset);
    if (dist < bestDist) {
      best = i;
      bestDist = dist;
    }
  }
  return best;
}

/** Próximo início de palavra depois da posição (ou o fim da letra). */
export function nextWordStart(plain, offset) {
  const text = String(plain ?? '');
  for (let i = offset + 1; i < text.length; i++) {
    if (text[i] !== ' ' && text[i - 1] === ' ') return i;
  }
  return text.length;
}

/** Início de palavra anterior à posição (ou 0). */
export function prevWordStart(plain, offset) {
  const text = String(plain ?? '');
  for (let i = Math.min(offset, text.length) - 1; i > 0; i--) {
    if (text[i] !== ' ' && text[i - 1] === ' ') return i;
  }
  return 0;
}

/** Normaliza o texto digitado: "[am7]" -> "Am7". Retorna '' se não for acorde. */
export function normalizeChordInput(raw) {
  let s = String(raw ?? '').trim().replace(/^\[|\]$/g, '').trim();
  s = s.replace(/^[a-g]/, (c) => c.toUpperCase()).replace(/\/([a-g])/, (_, c) => `/${c.toUpperCase()}`);
  return isChordToken(s) ? s : '';
}

/**
 * Campos a salvar ao trocar o tom de uma música.
 * Se a música ainda não tem `originalKey`, o tom anterior (se existir) passa a ser o tom dos acordes escritos.
 * Sem tom anterior, nada é fixado: evita transpor a partir de um texto parcial digitado no campo.
 */
export function songKeyPatch(song, newKey) {
  return {
    key: String(newKey ?? '').trim(),
    originalKey: song?.originalKey || song?.key || '',
  };
}
