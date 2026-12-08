/**
 * Serviço de importação e parsing de letras e cifras a partir de links
 * Suporta: Letras.mus.br e Cifra Club
 */

import {
  BOLD_CHORD_RE,
  BRACKET_CHORD_RE,
  CHORD_SOURCE,
  chordToSongKey,
  isChordToken,
  snapToWordStart,
} from './chordUtils.js';

export const IMPORT_FETCH_TIMEOUT_MS = 25_000;
const MAX_PARSE_CHARS = 200_000;

/** Localiza acordes soltos no texto (linha de cifra sem tags <b>). */
const PLAIN_CHORD_FIND_RE = new RegExp(CHORD_SOURCE, 'g');

/** Marcadores de seção / repetição que podem aparecer na linha de acordes. */
const CHORD_LINE_MARKER_RE = /^(Intro|Bis|Int|Refr[aã]o|Solo|Ponte|Bridge|Outro|\d+x)$/i;

/**
 * Normaliza e limpa as estrofes para respeitar a convenção do Cifra&Play:
 * - Estrofes separadas por linha dupla (\n\n)
 * - Linhas da mesma estrofe separadas por (\n)
 * - Trim em cada linha
 */
export function formatLyricsToCifraPlay(rawText) {
  if (!rawText) return '';

  // Quebra inicial em linhas
  const lines = rawText.split(/\r?\n/);
  const result = [];
  let prevEmpty = false;

  for (let line of lines) {
    // Remove zero-width spaces e espaços invisíveis
    const cleanLine = line.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();

    if (!cleanLine) {
      if (!prevEmpty && result.length > 0) {
        result.push('');
        prevEmpty = true;
      }
    } else {
      result.push(cleanLine);
      prevEmpty = false;
    }
  }

  // Remove linhas vazias no final
  while (result.length > 0 && result[result.length - 1] === '') {
    result.pop();
  }

  return result.join('\n');
}

/**
 * Converte notação markdown do Jina/CifraClub com acordes em negrito (**E**)
 * para a notação oficial do Cifra&Play com colchetes ([E])
 */
/** Linha de tablatura: começa com o nome da corda seguido de "|-" (ex.: "E|---5---|", "(4x) D|---"). */
const TAB_LINE_RE = /[A-Ga-g]\|-/;
/** Marcadores de repetição do Cifra Club que não fazem parte da letra. */
const CIFRA_MARKER_RE = /\bParte\s+\d+\s+de\s+\d+\b|\(\d+x\)/gi;

export function convertMarkdownChordsToCifraPlay(text) {
  if (!text) return '';

  // Linha a linha evita regex pesada em respostas enormes do proxy
  const converted = text
    .split(/\r?\n/)
    .filter((line) => !TAB_LINE_RE.test(line))
    .map((line) =>
      line
        .replace(CIFRA_MARKER_RE, '')
        .replace(BOLD_CHORD_RE, '[$1]')
        .replace(/[\u200B-\u200D\uFEFF]/g, '')
    )
    .join('\n');

  return formatLyricsToCifraPlay(converted);
}

/**
 * O Markdown do Jina cola acordes vizinhos (**B****E**) e apaga os espaços de coluna.
 * O HTML do <pre> do Cifra Club preserva esses espaços — usamos ele para posicionar.
 */

function decodeBasicEntities(text) {
  return String(text ?? '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

/** Quebra um trecho de texto em tokens de acorde/texto, preservando a coluna (índice). */
function tokenizePlainChordText(text, baseCol = 0) {
  const tokens = [];
  let last = 0;
  PLAIN_CHORD_FIND_RE.lastIndex = 0;
  let match;
  while ((match = PLAIN_CHORD_FIND_RE.exec(text)) !== null) {
    if (!isChordToken(match[0])) continue;
    const prev = match.index > 0 ? text[match.index - 1] : ' ';
    const next = text[match.index + match[0].length] || ' ';
    // Evita pegar "B" dentro de "Bis" / letras do meio da palavra
    if (/[A-Za-z0-9]/.test(prev) || /[a-zA-Z]/.test(next)) continue;
    if (last < match.index) {
      tokens.push({ type: 'text', value: text.slice(last, match.index), col: baseCol + last });
    }
    tokens.push({ type: 'chord', value: match[0], col: baseCol + match.index });
    last = match.index + match[0].length;
  }
  if (last < text.length) {
    tokens.push({ type: 'text', value: text.slice(last), col: baseCol + last });
  }
  return tokens;
}

/**
 * Converte o HTML de um bloco do Cifra Club em linhas de tokens
 * ({ type: 'text'|'chord', value, col }).
 */
function tokenizeCifraHtmlBlock(blockHtml) {
  const normalized = decodeBasicEntities(blockHtml)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?span[^>]*>/gi, '');

  const lines = [[]];
  let col = 0;
  // Captura <b data-chord-name="X">…</b>, <b>…</b> ou texto restante
  const pieceRe = /<b\b[^>]*data-chord-name="([^"]+)"[^>]*>[^<]*<\/b>|<b\b[^>]*>([^<]*)<\/b>|([^<]+)/gi;
  let piece;
  while ((piece = pieceRe.exec(normalized)) !== null) {
    if (piece[1] != null || piece[2] != null) {
      const name = String(piece[1] || piece[2] || '').trim();
      const visualLen = String(piece[0]).replace(/<[^>]+>/g, '').length || name.length;
      if (isChordToken(name)) {
        lines[lines.length - 1].push({ type: 'chord', value: name, col });
        col += visualLen;
      } else if (name) {
        lines[lines.length - 1].push({ type: 'text', value: name, col });
        col += name.length;
      }
      continue;
    }

    const raw = piece[3] || '';
    const chunks = raw.split('\n');
    chunks.forEach((chunk, index) => {
      if (index > 0) {
        lines.push([]);
        col = 0;
      }
      if (!chunk) return;
      // Só tokeniza acordes soltos em linhas que são claramente só cifra (ex.: "B E F# Bis")
      if (looksLikeChordOnlyText(chunk)) {
        for (const token of tokenizePlainChordText(chunk, col)) {
          lines[lines.length - 1].push(token);
        }
      } else {
        lines[lines.length - 1].push({ type: 'text', value: chunk, col });
      }
      col += chunk.length;
    });
  }

  while (lines.length > 1 && lines[lines.length - 1].length === 0) lines.pop();
  return lines;
}

/** Texto que só tem acordes/marcadores (sem letra) — seguro para expandir tokens. */
function looksLikeChordOnlyText(text) {
  const stripped = String(text ?? '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[\[\]\-–—()]/g, ' ')
    .trim();
  if (!stripped) return false;
  return stripped.split(/\s+/).every((part) => isChordToken(part) || CHORD_LINE_MARKER_RE.test(part));
}

function isChordOnlyLine(tokens) {
  if (!tokens.some((t) => t.type === 'chord')) return false;
  return tokens.every((t) => {
    if (t.type === 'chord') return true;
    const compact = t.value.replace(/[\s\u200B-\u200D\uFEFF\-–—()[\]]+/g, '');
    if (!compact) return true;
    if (CHORD_LINE_MARKER_RE.test(compact)) return true;
    return compact.split(/\s+/).every((part) => isChordToken(part) || CHORD_LINE_MARKER_RE.test(part));
  });
}

function isLyricLine(tokens) {
  return tokens.some((t) => t.type === 'text' && /[A-Za-zÀ-ÿ(]/.test(t.value));
}

function tokensToCifraLine(tokens) {
  let out = '';
  for (const token of tokens) {
    out += token.type === 'chord' ? `[${token.value}]` : token.value;
  }
  return out.replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/[ \t]+$/g, '');
}

/** Insere [acordes] na letra usando a coluna monoespaçada da linha de cima. */
function mergeChordIntoLyric(chordTokens, lyricTokens) {
  const chords = chordTokens.filter((t) => t.type === 'chord');
  const plain = tokensToCifraLine(lyricTokens).replace(/^[ \t]+/, '');

  // Um único acorde na linha de cima: no Cifra Club costuma ser o acorde da frase → início da letra.
  // (Os espaços à esquerda no HTML muitas vezes não correspondem à sílaba musical.)
  if (chords.length === 1) {
    return `[${chords[0].value}] ${plain}`.replace(/[ \t]+$/g, '');
  }

  // Vários acordes: usa a coluna absoluta do HTML (monoespaçada), igual ao Cifra Club.
  // Ex.: espaços antes de B alinham com "sala"; E mais à direita com "madrugada".
  const stripMap = [];
  let rawPlain = '';
  const rawLyric = lyricTokens.map((t) => (t.type === 'chord' ? `[${t.value}]` : t.value)).join('');
  for (let i = 0; i < rawLyric.length; i++) {
    const ch = rawLyric[i];
    if (/[\u200B-\u200D\uFEFF]/.test(ch)) {
      stripMap[i] = rawPlain.length;
      continue;
    }
    stripMap[i] = rawPlain.length;
    rawPlain += ch;
  }
  stripMap[rawLyric.length] = rawPlain.length;

  const insertions = chords
    .map((t) => {
      const rawOffset = Math.min(Math.max(0, t.col), rawLyric.length);
      const approx = Math.min(stripMap[rawOffset] ?? rawPlain.length, rawPlain.length);
      // Encaixa no início da palavra mais próxima (B em "sala", não em "s[B]ala")
      return {
        chord: t.value,
        offset: snapToWordStart(rawPlain, approx),
      };
    })
    .sort((a, b) => b.offset - a.offset);

  let result = rawPlain;
  for (const { chord, offset } of insertions) {
    const at = Math.min(offset, result.length);
    result = `${result.slice(0, at)}[${chord}]${result.slice(at)}`;
  }
  return result.replace(/^[ \t]+/, '').replace(/[ \t]+$/g, '');
}

function mergeChordLines(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const current = lines[i];
    const next = lines[i + 1];
    if (next && isChordOnlyLine(current) && isLyricLine(next) && !isChordOnlyLine(next)) {
      out.push(mergeChordIntoLyric(current, next));
      i += 1;
    } else {
      out.push(tokensToCifraLine(current));
    }
  }
  return out
    .map((line) =>
      line
        .replace(/\(\s*\)\s*(Int|Bis)\b/gi, '')
        .replace(/[\u200B-\u200D\uFEFF]/g, '')
        .trim()
    )
    .filter((line) => line && !CHORD_LINE_MARKER_RE.test(line) && !/^\(\s*\)$/.test(line))
    .join('\n');
}

/**
 * Converte o HTML retornado pelo Jina (pre do Cifra Club) em letra Cifra&Play
 * com acordes na posição correta da sílaba.
 */
export function convertCifraClubHtmlToCifraPlay(html) {
  if (!html) return '';

  const preMatch = html.match(/<pre\b[^>]*>([\s\S]*?)<\/pre>/i);
  const body = preMatch ? preMatch[1] : html;

  const blockRe = /<div\b[^>]*class="[^"]*\bkvMV\b[^"]*"[^>]*>([\s\S]*?)<\/div>/gi;
  const blocks = [];
  let blockMatch;
  while ((blockMatch = blockRe.exec(body)) !== null) {
    blocks.push(blockMatch[1]);
  }

  const sources = blocks.length > 0 ? blocks : [body];
  const stanzas = sources
    .map((block) => {
      if (TAB_LINE_RE.test(block)) return '';
      const cleaned = block.replace(CIFRA_MARKER_RE, '');
      return mergeChordLines(tokenizeCifraHtmlBlock(cleaned));
    })
    .filter(Boolean);

  return formatLyricsToCifraPlay(stanzas.join('\n\n'));
}

/** Título/artista a partir da URL do Cifra Club (fallback quando o HTML não traz Title). */
export function titleArtistFromCifraClubUrl(sourceUrl) {
  try {
    const { pathname } = new URL(sourceUrl);
    const parts = pathname.split('/').filter(Boolean);
    if (parts.length < 2) return { title: '', artist: '' };
    const slugToName = (slug) =>
      decodeURIComponent(slug)
        .replace(/-/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase());
    return { artist: slugToName(parts[0]), title: slugToName(parts[1]) };
  } catch {
    return { title: '', artist: '' };
  }
}

/**
 * Extrai Artista e Título do cabeçalho Markdown de resposta
 */
export function parseHeaderTitle(titleHeader) {
  if (!titleHeader) return { title: '', artist: '' };

  // Geralmente: "Nome da Música - Nome do Artista - LETRAS.MUS.BR" ou "- Cifra Club"
  const cleaned = titleHeader
    .replace(/\s*-\s*LETRAS\.MUS\.BR/i, '')
    .replace(/\s*-\s*Cifra Club/i, '')
    .trim();

  const parts = cleaned.split(/\s+-\s+/);
  if (parts.length >= 2) {
    return {
      title: parts[0].trim(),
      artist: parts[1].trim()
    };
  }

  return {
    title: cleaned,
    artist: ''
  };
}

/**
 * Tenta inferir o primeiro acorde para sugerir como Tom (Key)
 */
export function inferSongKey(lyrics) {
  if (!lyrics) return '';
  for (const match of lyrics.matchAll(BRACKET_CHORD_RE)) {
    if (isChordToken(match[1])) return chordToSongKey(match[1]);
  }
  return '';
}

function trimForParse(text) {
  if (!text || text.length <= MAX_PARSE_CHARS) return text || '';
  return text.slice(0, MAX_PARSE_CHARS);
}

/**
 * Parseia o corpo retornado pelo proxy Jina (após o fetch).
 * @param {string} rawText
 * @param {string} sourceUrl
 * @param {{ format?: 'html'|'markdown' }} [options]
 */
export function parseSongFromJinaResponse(rawText, sourceUrl, options = {}) {
  const isLetras = /letras\.mus\.br/i.test(sourceUrl);
  const isCifraClub = /cifraclub\.com\.br/i.test(sourceUrl);
  const format = options.format || ( /<pre\b/i.test(rawText) ? 'html' : 'markdown');

  const titleMatch = rawText.match(/^Title:\s*([^\r\n]+)/im);
  let headerInfo = parseHeaderTitle(titleMatch ? titleMatch[1] : '');
  if (!headerInfo.title && isCifraClub) {
    headerInfo = { ...headerInfo, ...titleArtistFromCifraClubUrl(sourceUrl) };
  }

  const contentIndex = rawText.indexOf('Markdown Content:');
  let content = contentIndex !== -1 ? rawText.slice(contentIndex + 'Markdown Content:'.length) : rawText;
  content = trimForParse(content);

  if (isLetras) {
    const cutPos = content.search(/\n\*\s*\*\s*\*|\n###\s+/);
    if (cutPos !== -1) {
      content = content.slice(0, cutPos);
    }
  }

  let formattedLyrics = '';
  let inferredKey = '';

  if (isCifraClub) {
    formattedLyrics =
      format === 'html'
        ? convertCifraClubHtmlToCifraPlay(content)
        : convertMarkdownChordsToCifraPlay(content);
    // Fallback se o HTML vier vazio/inesperado
    if (!formattedLyrics && format === 'html') {
      formattedLyrics = convertMarkdownChordsToCifraPlay(content);
    }
    inferredKey = inferSongKey(formattedLyrics);
  } else {
    formattedLyrics = formatLyricsToCifraPlay(content);
  }

  if (!formattedLyrics) {
    throw new Error('Não foi possível identificar a letra no link fornecido.');
  }

  return {
    title: headerInfo.title || 'Música Importada',
    artist: headerInfo.artist || '',
    lyrics: formattedLyrics,
    key: inferredKey,
    // Tom em que os acordes estão escritos. Não muda quando o usuário ajusta o tom.
    originalKey: inferredKey,
    style: '',
    sourceUrl: sourceUrl.trim(),
  };
}

/**
 * Busca letra ou cifra a partir de uma URL (rede + parse).
 * @param {object} [options]
 * @param {AbortSignal} [options.signal] — cancelamento (fechar modal / nova busca)
 */
export async function fetchSongFromUrl(targetUrl, options = {}) {
  const { signal: externalSignal } = options;
  const url = targetUrl.trim();
  if (!url) {
    throw new Error('Por favor, informe um link válido.');
  }

  const isLetras = /letras\.mus\.br/i.test(url);
  const isCifraClub = /cifraclub\.com\.br/i.test(url);

  if (!isLetras && !isCifraClub) {
    throw new Error('No momento, aceitamos links do Letras.mus.br ou CifraClub.com.br');
  }

  const jinaUrl = `https://r.jina.ai/${encodeURIComponent(url)}`;
  const headers = {};
  let responseFormat = 'markdown';

  if (isLetras) {
    headers['X-Target-Selector'] = '.lyric-original';
  } else if (isCifraClub) {
    // HTML preserva os espaços de coluna entre acordes; o markdown cola **B****E**.
    headers['X-Target-Selector'] = 'pre';
    headers['X-Return-Format'] = 'html';
    responseFormat = 'html';
  }

  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => timeoutController.abort(), IMPORT_FETCH_TIMEOUT_MS);

  const onExternalAbort = () => timeoutController.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timeoutId);
      throw new Error('Busca cancelada.');
    }
    externalSignal.addEventListener('abort', onExternalAbort);
  }

  try {
    const metaPromise =
      isCifraClub && responseFormat === 'html'
        ? fetch(jinaUrl, {
            headers: { 'X-Target-Selector': 'pre' },
            signal: timeoutController.signal,
          })
            .then(async (res) => (res.ok ? trimForParse(await res.text()) : ''))
            .catch(() => '')
        : Promise.resolve('');

    const response = await fetch(jinaUrl, { headers, signal: timeoutController.signal });
    if (!response.ok) {
      throw new Error(`Falha ao obter os dados da música (${response.status} ${response.statusText}). Verifique se o link está correto.`);
    }

    const rawText = trimForParse(await response.text());
    const metaText = await metaPromise;
    await new Promise((resolve) => setTimeout(resolve, 0));

    let parsed = parseSongFromJinaResponse(rawText, url, { format: responseFormat });
    if (metaText) {
      const titleMatch = metaText.match(/^Title:\s*([^\r\n]+)/im);
      if (titleMatch) {
        const headerInfo = parseHeaderTitle(titleMatch[1]);
        if (headerInfo.title) {
          parsed = {
            ...parsed,
            title: headerInfo.title,
            artist: headerInfo.artist || parsed.artist,
          };
        }
      }
    }
    return parsed;
  } catch (err) {
    if (timeoutController.signal.aborted) {
      if (externalSignal?.aborted) {
        throw new Error('Busca cancelada.');
      }
      throw new Error(`A busca demorou mais de ${IMPORT_FETCH_TIMEOUT_MS / 1000} segundos. Verifique sua internet ou tente outro link.`);
    }
    if (err?.name === 'TypeError' && /fetch/i.test(String(err.message))) {
      throw new Error('Não foi possível conectar ao serviço de importação. Verifique sua internet.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}
