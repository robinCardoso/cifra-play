import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useLibrary } from '../store/LibraryContext';
import useIsMobile from '../hooks/useIsMobile';
import {
    isChordToken,
    getPlayableLyrics,
    songKeyPatch,
    transposeChordToken,
    prefersFlats,
    splitChordSegments,
    chordSegmentFlowStyle,
    chordSegmentDisplayText,
    getChordPlacements,
    plainLyricLine,
    insertChordAt,
    removeChordAt,
    renameChordAt,
    moveChord,
    findPlacementIndex,
    nextWordStart,
    prevWordStart,
} from '../services/chordUtils';
import ChordEditLine from './ChordEditLine';
import { 
  CaretLeft, 
  CaretRight, 
  XCircle, 
  TextT, 
  Columns, 
  ArrowsOut, 
  ArrowsIn,
  MagnifyingGlass,
  ArrowUUpLeft,
  MusicNotes,
  SlidersHorizontal,
  X,
  PencilSimple,
  Check,
  Plus,
  Minus,
  MonitorPlay,
} from '@phosphor-icons/react';

function parseLyrics(text) {
    if (!text || !String(text).trim()) return [['']];
    return String(text).split(/\n\s*\n/).map((stanza) => stanza.split('\n'));
}

function serializeLyrics(stanzas) {
    if (!stanzas?.length) return '';
    return stanzas.map((s) => s.join('\n')).join('\n\n');
}

function normalizeSearchText(str) {
    return String(str || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
}

function findMatchingLyricLine(lyrics, normalizedQuery) {
    if (!lyrics || !normalizedQuery) return '';
    const lines = String(lyrics).split('\n');
    for (const rawLine of lines) {
        const clean = rawLine.replace(/\[[^\]]+\]/g, '').trim();
        if (!clean) continue;
        if (normalizeSearchText(clean).includes(normalizedQuery)) {
            return clean;
        }
    }
    return '';
}

function getSelectionOffsets(el) {
    const sel = window.getSelection();
    if (!sel?.rangeCount || !el) return { start: 0, end: 0, collapsed: true };
    const range = sel.getRangeAt(0);
    if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) {
        return { start: 0, end: 0, collapsed: true };
    }
    const startProbe = document.createRange();
    startProbe.selectNodeContents(el);
    startProbe.setEnd(range.startContainer, range.startOffset);
    const endProbe = document.createRange();
    endProbe.selectNodeContents(el);
    endProbe.setEnd(range.endContainer, range.endOffset);
    return {
        start: startProbe.toString().length,
        end: endProbe.toString().length,
        collapsed: range.collapsed,
    };
}

function setCaretOffset(el, offset) {
    if (!el) return;
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();

    if (offset === 'end') {
        range.selectNodeContents(el);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
        return;
    }

    let remaining = Math.max(0, Number(offset) || 0);
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
        const len = node.textContent?.length ?? 0;
        if (remaining <= len) {
            range.setStart(node, remaining);
            range.collapse(true);
            sel.removeAllRanges();
            sel.addRange(range);
            return;
        }
        remaining -= len;
        node = walker.nextNode();
    }

    range.selectNodeContents(el);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
}

function EditableLyricLine({
    stanzaIndex,
    lineIndex,
    line,
    onCommit,
    onRequestNewLine,
    onRequestNewStanza,
    onMergeWithPrevious,
    onNavigateLine,
}) {
    const ref = useRef(null);

    useEffect(() => {
        const el = ref.current;
        if (!el || document.activeElement === el) return;
        const next = line ?? '';
        if (el.textContent !== next) el.textContent = next;
    }, [line, stanzaIndex, lineIndex]);

    return (
        <div
            ref={ref}
            contentEditable
            suppressContentEditableWarning
            data-stanza={stanzaIndex}
            data-line={lineIndex}
            className="lyric-line outline-none rounded-sm focus:ring-1 focus:ring-amber-500/40 caret-amber-400 selection:bg-amber-500/30"
            onInput={(e) => {
                const text = (e.currentTarget.textContent ?? '').replace(/\r?\n/g, '');
                onCommit(stanzaIndex, lineIndex, text);
            }}
            onPaste={(e) => {
                e.preventDefault();
                const pasted = (e.clipboardData?.getData('text/plain') ?? '').replace(/\r?\n/g, ' ');
                const el = e.currentTarget;
                const { start, end } = getSelectionOffsets(el);
                const cur = el.textContent ?? '';
                const next = cur.slice(0, start) + pasted + cur.slice(end);
                el.textContent = next;
                setCaretOffset(el, start + pasted.length);
                onCommit(stanzaIndex, lineIndex, next);
            }}
            onKeyDown={(e) => {
                const el = e.currentTarget;
                const { start, end, collapsed } = getSelectionOffsets(el);
                const cur = el.textContent ?? '';

                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    const before = cur.slice(0, start);
                    const after = cur.slice(end);
                    if (before !== cur) el.textContent = before;
                    onRequestNewStanza(stanzaIndex, lineIndex, before, after);
                    return;
                }
                if (e.key === 'Enter') {
                    e.preventDefault();
                    const before = cur.slice(0, start);
                    const after = cur.slice(end);
                    if (before !== cur) el.textContent = before;
                    onRequestNewLine(stanzaIndex, lineIndex, before, after);
                    return;
                }
                if (e.key === 'Backspace' && collapsed && start === 0) {
                    if (lineIndex > 0 || stanzaIndex > 0) {
                        e.preventDefault();
                        onMergeWithPrevious(stanzaIndex, lineIndex, cur);
                    }
                    return;
                }
                if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    onNavigateLine(stanzaIndex, lineIndex, -1, start);
                    return;
                }
                if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    onNavigateLine(stanzaIndex, lineIndex, 1, start);
                }
            }}
        />
    );
}

const StageMode = ({ onClose }) => {
    const BASE_STAGE_WIDTH = 1920;
    const BASE_STAGE_HEIGHT = 1080;

    const isMobile = useIsMobile();

    const { 
        activeRepertoire, 
        songLibrary, 
        keys,
        fontSize, setFontSize,
        columnCount, setColumnCount,
        activeSongId,
        updateSong,
        isTeleprompterOpen,
        openTeleprompter,
    } = useLibrary();

    const [isEditing, setIsEditing] = useState(false);
    const [editStanzas, setEditStanzas] = useState(() => [['']]);
    const editStanzasRef = useRef([['']]);
    // Modo Acordes dentro da edição: posicionar acordes sobre a letra
    const [chordMode, setChordMode] = useState(false);
    const [chordSel, setChordSel] = useState(null); // { stanzaIndex, lineIndex, idx }
    const chordModeRef = useRef(false);
    const chordSelRef = useRef(null);
    const chordHistoryRef = useRef([]);
    useEffect(() => {
        chordModeRef.current = chordMode;
        chordSelRef.current = chordSel;
    }, [chordMode, chordSel]);
    const [currentIndex, setCurrentIndex] = useState(() => {
        if (activeSongId && activeRepertoire) {
            const index = activeRepertoire.songIds.indexOf(activeSongId);
            return index !== -1 ? index : 0;
        }
        return 0;
    });
    
    const [currentPage, setCurrentPage] = useState(0);
    const [totalPages, setTotalPages] = useState(1);
    const [stageScale, setStageScale] = useState(1);
    const [centerOffsetTop, setCenterOffsetTop] = useState(0);
    const [stageColumnOverride, setStageColumnOverride] = useState(null);
    const [isDebugMode, setIsDebugMode] = useState(false);
    const [debugMetrics, setDebugMetrics] = useState({ scrollLeft: 0, step: 0, maxScrollLeft: 0 });
    const [editLayoutTick, setEditLayoutTick] = useState(0);
    const [keepStanzaTogether, setKeepStanzaTogether] = useState(true);
    const [pageVisualOffset, setPageVisualOffset] = useState(0);
    
    // Estados da Busca (On-the-fly)
    const [isSearchOpen, setIsSearchOpen] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [searchSelectedIndex, setSearchSelectedIndex] = useState(0);
    const [isKeyPickerOpen, setIsKeyPickerOpen] = useState(false);
    const [draftKey, setDraftKey] = useState('');
    const [offScriptSong, setOffScriptSong] = useState(() => {
        if (activeSongId && activeRepertoire && !activeRepertoire.songIds.includes(activeSongId)) {
            return songLibrary.find(s => s.id === activeSongId) || null;
        }
        return null;
    });
    const searchInputRef = useRef(null);
    const saveLyricsTimeoutRef = useRef(null);
    const pendingLyricsRef = useRef('');

    // ── Estados Mobile ──
    const [mobileControlsOpen, setMobileControlsOpen] = useState(false);
    const [swipeOffset, setSwipeOffset] = useState(0);      // feedback visual do swipe
    const [isDragging, setIsDragging] = useState(false);    // para cursor e feedback mouse
    const touchStartX = useRef(null);
    const touchStartY = useRef(null);
    const swipeLockedH = useRef(false);
    const mobileContainerRef = useRef(null);


    const lyricsViewRef = useRef(null);

    const getPaginationMetrics = (el) => {
        const style = window.getComputedStyle(el);
        const padL = parseFloat(style.paddingLeft) || 0;
        const padR = parseFloat(style.paddingRight) || 0;
        const gap = parseFloat(style.columnGap) || 64;
        const contentWidth = Math.max(1, el.clientWidth - padL - padR);
        // Em CSS multi-column, a próxima "página" começa após 1 bloco visível de colunas:
        // largura útil + gap. Usar clientWidth puro causa drift entre páginas.
        const step = Math.max(1, Math.round(contentWidth + gap));
        const maxScrollLeft = Math.max(0, el.scrollWidth - el.clientWidth);
        return { step, maxScrollLeft, padL, padR, gap, sourceWidth: el.scrollWidth };
    };

    const snapToPage = (el, page, total) => {
        const { step, maxScrollLeft } = getPaginationMetrics(el);
        const safePage = Math.max(0, Math.min(page, Math.max(0, total - 1)));
        const virtualTargetLeft = safePage * step;
        const targetLeft = Math.min(virtualTargetLeft, maxScrollLeft);
        const visualOffset = Math.max(0, virtualTargetLeft - targetLeft);
        el.scrollTo({ left: targetLeft, behavior: 'auto' });
        setPageVisualOffset(visualOffset);
        setDebugMetrics({ scrollLeft: targetLeft, step, maxScrollLeft });
        return safePage;
    };


    const toggleFullscreen = () => {
        if (!document.fullscreenElement) {
            document.documentElement.requestFullscreen().catch(e => console.error(e));
        } else if (document.exitFullscreen) {
            document.exitFullscreen();
        }
    };

    useEffect(() => {
        const updateStageScale = () => {
            const widthRatio = window.innerWidth / BASE_STAGE_WIDTH;
            // Desconta a altura do header (aprox 104px)
            const availableHeight = isMobile ? window.innerHeight : (window.innerHeight - 104);
            const heightRatio = availableHeight / BASE_STAGE_HEIGHT;
            setStageScale(Math.max(0.2, Math.min(widthRatio, heightRatio)));
        };

        updateStageScale();
        window.addEventListener('resize', updateStageScale);
        return () => window.removeEventListener('resize', updateStageScale);
    }, [isMobile]);
    const resolvedSongId = activeRepertoire?.songIds[currentIndex] || activeSongId;
    const currentSong = offScriptSong || songLibrary.find(s => s.id === resolvedSongId);
    const nextSongId = activeRepertoire?.songIds[currentIndex + 1];
    const nextSong = offScriptSong ? null : songLibrary.find(s => s.id === nextSongId);

    // Motor de Decisão de Colunas:
    // 1) Override da sessão de palco (botão de colunas no StageMode)
    // 2) Preferência da música
    // 3) Configuração global
    const activeCols = stageColumnOverride ?? currentSong?.columns ?? columnCount ?? 1;
    // Mobile: telas estreitas não exibem 2 colunas (a preferência 2 col. vale no desktop/ensaio).
    const effectiveCols = isMobile ? 1 : activeCols;

    // Na edição mostra o texto salvo (tom original). No palco, os acordes acompanham o tom escolhido.
    const displayLyrics = isEditing
        ? serializeLyrics(editStanzas)
        : (currentSong ? getPlayableLyrics(currentSong) : '');

    const saveLyricsDebounced = (songId, lyrics) => {
        pendingLyricsRef.current = lyrics;
        if (saveLyricsTimeoutRef.current) {
            clearTimeout(saveLyricsTimeoutRef.current);
        }
        saveLyricsTimeoutRef.current = setTimeout(() => {
            updateSong(songId, { lyrics: pendingLyricsRef.current });
            saveLyricsTimeoutRef.current = null;
        }, 250);
    };

    const flushPendingLyrics = (songId) => {
        if (!songId) return;
        if (saveLyricsTimeoutRef.current) {
            clearTimeout(saveLyricsTimeoutRef.current);
            saveLyricsTimeoutRef.current = null;
        }
        if (typeof pendingLyricsRef.current === 'string') {
            updateSong(songId, { lyrics: pendingLyricsRef.current });
        }
    };

    const focusLyricLine = (stanzaIndex, lineIndex, offset = 'end') => {
        requestAnimationFrame(() => {
            const el = lyricsViewRef.current?.querySelector(
                `[data-stanza="${stanzaIndex}"][data-line="${lineIndex}"]`
            );
            if (el) {
                el.focus();
                setCaretOffset(el, offset);
            }
        });
    };

    const commitEditStanzas = (nextStanzas) => {
        editStanzasRef.current = nextStanzas;
        setEditStanzas(nextStanzas);
        setEditLayoutTick((t) => t + 1);
        const serialized = serializeLyrics(nextStanzas);
        pendingLyricsRef.current = serialized;
        if (currentSong?.id) saveLyricsDebounced(currentSong.id, serialized);
    };

    // ── Modo Acordes: alterações de posição (com desfazer) ──
    const applyLineChange = (stanzaIndex, lineIndex, transform) => {
        const current = editStanzasRef.current;
        if (current[stanzaIndex]?.[lineIndex] === undefined) return null;
        const next = current.map((s, sIdx) =>
            sIdx === stanzaIndex ? s.map((l, lIdx) => (lIdx === lineIndex ? transform(l) : l)) : s
        );
        chordHistoryRef.current = [...chordHistoryRef.current.slice(-99), current];
        commitEditStanzas(next);
        return next;
    };

    const chordInsert = (stanzaIndex, lineIndex, offset, chord) => {
        applyLineChange(stanzaIndex, lineIndex, (l) => insertChordAt(l, offset, chord));
    };

    const chordRename = (stanzaIndex, lineIndex, idx, chord) => {
        applyLineChange(stanzaIndex, lineIndex, (l) => renameChordAt(l, idx, chord));
    };

    const chordMoveTo = (stanzaIndex, lineIndex, idx, offset) => {
        const line = editStanzasRef.current[stanzaIndex]?.[lineIndex] ?? '';
        const placement = getChordPlacements(line)[idx];
        if (!placement) return;
        const next = applyLineChange(stanzaIndex, lineIndex, (l) => moveChord(l, idx, offset));
        if (!next) return;
        // Mantém o acorde selecionado depois de mover (o índice pode mudar pela ordem)
        const newIdx = findPlacementIndex(next[stanzaIndex][lineIndex], placement.chord, Math.max(0, Math.min(offset, plainLyricLine(line).length)));
        setChordSel(newIdx >= 0 ? { stanzaIndex, lineIndex, idx: newIdx } : null);
    };

    const chordDelete = (stanzaIndex, lineIndex, idx) => {
        applyLineChange(stanzaIndex, lineIndex, (l) => removeChordAt(l, idx));
        setChordSel(null);
    };

    const chordUndo = () => {
        const history = chordHistoryRef.current;
        if (!history.length) return;
        const previous = history[history.length - 1];
        chordHistoryRef.current = history.slice(0, -1);
        setChordSel(null);
        commitEditStanzas(previous);
    };

    const handleLineCommit = (stanzaIndex, lineIndex, text) => {
        const current = editStanzasRef.current;
        if (!current[stanzaIndex]) return;
        const next = current.map((s, sIdx) =>
            sIdx === stanzaIndex ? s.map((l, lIdx) => (lIdx === lineIndex ? text : l)) : s
        );
        commitEditStanzas(next);
    };

    const handleRequestNewLine = (stanzaIndex, lineIndex, beforeText, afterText) => {
        const current = editStanzasRef.current;
        if (!current[stanzaIndex]) return;
        const next = current.map((s, sIdx) => {
            if (sIdx !== stanzaIndex) return s;
            const copy = [...s];
            copy[lineIndex] = beforeText;
            copy.splice(lineIndex + 1, 0, afterText);
            return copy;
        });
        commitEditStanzas(next);
        focusLyricLine(stanzaIndex, lineIndex + 1, 0);
    };

    const handleRequestNewStanza = (stanzaIndex, lineIndex, beforeText, afterText) => {
        const current = editStanzasRef.current;
        if (!current[stanzaIndex]) return;
        const curStanza = current[stanzaIndex];
        const head = [...curStanza.slice(0, lineIndex), beforeText];
        const tailLines = curStanza.slice(lineIndex + 1);
        const newStanza = afterText !== '' || tailLines.length === 0 ? [afterText, ...tailLines] : tailLines;
        const next = [
            ...current.slice(0, stanzaIndex),
            head,
            newStanza,
            ...current.slice(stanzaIndex + 1),
        ];
        commitEditStanzas(next);
        focusLyricLine(stanzaIndex + 1, 0, 0);
    };

    const handleMergeWithPrevious = (stanzaIndex, lineIndex, currentLineText) => {
        const current = editStanzasRef.current;
        if (lineIndex > 0) {
            const prevText = current[stanzaIndex]?.[lineIndex - 1] ?? '';
            const next = current.map((s, sIdx) => {
                if (sIdx !== stanzaIndex) return s;
                const copy = [...s];
                copy[lineIndex - 1] = prevText + currentLineText;
                copy.splice(lineIndex, 1);
                return copy;
            });
            commitEditStanzas(next);
            focusLyricLine(stanzaIndex, lineIndex - 1, prevText.length);
            return;
        }

        if (stanzaIndex <= 0) return;
        const prevStanza = current[stanzaIndex - 1] ?? [''];
        const curStanza = current[stanzaIndex] ?? [''];

        if (curStanza.length === 1 && currentLineText === '') {
            const next = [...current.slice(0, stanzaIndex), ...current.slice(stanzaIndex + 1)];
            commitEditStanzas(next);
            focusLyricLine(stanzaIndex - 1, Math.max(0, prevStanza.length - 1), 'end');
            return;
        }

        if (prevStanza.length === 1 && prevStanza[0] === '') {
            const next = [...current.slice(0, stanzaIndex - 1), ...current.slice(stanzaIndex)];
            commitEditStanzas(next);
            focusLyricLine(stanzaIndex - 1, 0, 0);
            return;
        }

        const targetLineIndex = prevStanza.length;
        const mergedStanza = [...prevStanza, currentLineText, ...curStanza.slice(1)];
        const next = [
            ...current.slice(0, stanzaIndex - 1),
            mergedStanza,
            ...current.slice(stanzaIndex + 1),
        ];
        commitEditStanzas(next);
        focusLyricLine(stanzaIndex - 1, targetLineIndex, 0);
    };

    const handleNavigateLine = (stanzaIndex, lineIndex, direction, caretOffset) => {
        const current = editStanzasRef.current;
        let targetStanza = stanzaIndex;
        let targetLine = lineIndex + direction;

        if (targetLine < 0) {
            if (stanzaIndex <= 0) return;
            targetStanza = stanzaIndex - 1;
            targetLine = Math.max(0, (current[targetStanza]?.length ?? 1) - 1);
        } else if (targetLine >= (current[stanzaIndex]?.length ?? 0)) {
            if (stanzaIndex >= current.length - 1) return;
            targetStanza = stanzaIndex + 1;
            targetLine = 0;
        }

        const targetText = current[targetStanza]?.[targetLine] ?? '';
        focusLyricLine(targetStanza, targetLine, Math.min(caretOffset, targetText.length));
    };

    const enterEditMode = () => {
        const lyrics = currentSong?.lyrics || '';
        const parsed = parseLyrics(lyrics);
        editStanzasRef.current = parsed;
        setEditStanzas(parsed);
        pendingLyricsRef.current = lyrics;
        chordHistoryRef.current = [];
        setChordMode(false);
        setChordSel(null);
        setIsEditing(true);
    };

    const exitEditMode = () => {
        const cleaned = [...editStanzasRef.current];
        while (cleaned.length > 1 && cleaned[cleaned.length - 1].every((l) => l === '')) {
            cleaned.pop();
        }
        const finalLyrics = serializeLyrics(cleaned);
        pendingLyricsRef.current = finalLyrics;
        flushPendingLyrics(currentSong?.id);
        setChordMode(false);
        setChordSel(null);
        chordHistoryRef.current = [];
        setIsEditing(false);
    };

    const handleOpenTeleprompter = () => {
        if (!activeRepertoire) return;
        if (isEditing) exitEditMode();
        openTeleprompter({ fromStage: true });
    };

    useEffect(() => {
        if (!activeSongId || !activeRepertoire) return;
        const idx = activeRepertoire.songIds.indexOf(activeSongId);
        if (idx !== -1 && idx !== currentIndex) {
            setCurrentIndex(idx);
            setOffScriptSong(null);
            setCurrentPage(0);
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeSongId, activeRepertoire?.id]);

    useEffect(() => {
        if (!isEditing) return;
        const lyrics = currentSong?.lyrics || '';
        const parsed = parseLyrics(lyrics);
        editStanzasRef.current = parsed;
        setEditStanzas(parsed);
        pendingLyricsRef.current = lyrics;
    }, [isEditing, resolvedSongId]); // eslint-disable-line react-hooks/exhaustive-deps

    // Mesma árvore DOM no palco e na edição (estrofes, linhas, estrofes juntas)
    const formatLyrics = (text, editable = false) => {
        if (!text && !editable) return null;
        const stanzas = editable
            ? editStanzas
            : (text ? text.split(/\n\s*\n/).map((s) => s.split('\n')) : [['']]);

        const stanzaFlowClass =
            keepStanzaTogether && effectiveCols === 1 ? 'keep-stanza-together' : '';

        return stanzas.map((lines, stanzaIndex) => (
            <div
                key={stanzaIndex}
                className={`lyric-stanza ${stanzaFlowClass}`}
            >
                {lines.map((line, lineIndex) => {
                    if (editable && chordMode) {
                        const selectedIdx =
                            chordSel && chordSel.stanzaIndex === stanzaIndex && chordSel.lineIndex === lineIndex
                                ? chordSel.idx
                                : null;
                        return (
                            <ChordEditLine
                                key={`${stanzaIndex}-${lineIndex}`}
                                stanzaIndex={stanzaIndex}
                                lineIndex={lineIndex}
                                line={line}
                                selectedIdx={selectedIdx}
                                onSelect={(sI, lI, idx) =>
                                    setChordSel(idx === null ? null : { stanzaIndex: sI, lineIndex: lI, idx })
                                }
                                onInsert={chordInsert}
                                onRename={chordRename}
                                onMove={chordMoveTo}
                            />
                        );
                    }
                    if (editable) {
                        return (
                            <EditableLyricLine
                                key={`${stanzaIndex}-${lineIndex}`}
                                stanzaIndex={stanzaIndex}
                                lineIndex={lineIndex}
                                line={line}
                                onCommit={handleLineCommit}
                                onRequestNewLine={handleRequestNewLine}
                                onRequestNewStanza={handleRequestNewStanza}
                                onMergeWithPrevious={handleMergeWithPrevious}
                                onNavigateLine={handleNavigateLine}
                            />
                        );
                    }
                    const segments = splitChordSegments(line);
                    return (
                        <div key={`${stanzaIndex}-${lineIndex}`} className="lyric-line">
                            {segments.length === 0 ? (
                                <>&nbsp;</>
                            ) : (
                                segments.map((seg, segIndex) => {
                                    const key = `${stanzaIndex}-${lineIndex}-${segIndex}`;
                                    if (seg.chord === null) {
                                        return <React.Fragment key={key}>{seg.text}</React.Fragment>;
                                    }
                                    // Intro: NBSP + minWidth. Verso: texto da sílaba, quebra sem degrau.
                                    const chordText = chordSegmentDisplayText(seg.chord, seg.text);
                                    return (
                                        <span key={key} className="chord-seg" style={chordSegmentFlowStyle(seg.chord, seg.text)}>
                                            <span className="chord">{seg.chord}</span>
                                            <span className="chord-text">{chordText}</span>
                                        </span>
                                    );
                                })
                            )}
                        </div>
                    );
                })}
            </div>
        ));
    };

    // Calcular páginas sempre que a música, fonte, colunas ou LETRA mudar
    useEffect(() => {
        let rafId;
        const calculatePages = () => {
            if (lyricsViewRef.current) {
                const el = lyricsViewRef.current;
                
                // SEGURANÇA: Se a altura for muito pequena ou zero (durante o reflow), 
                // não mede, pois os resultados serão fantasmas.
                if (el.clientHeight < 100) return;
                const { step, maxScrollLeft } = getPaginationMetrics(el);
                // Se houver qualquer overflow horizontal parcial,
                // já existe uma próxima página válida.
                const pages = Math.max(1, Math.ceil(maxScrollLeft / step) + 1);
                setTotalPages(pages);
                setDebugMetrics({ scrollLeft: el.scrollLeft, step, maxScrollLeft });
                if (currentPage === 0) setPageVisualOffset(0);
                if (pages === 1) {
                    const freeSpace = el.clientHeight - el.scrollHeight;
                    const extraTop = Math.max(0, Math.floor(freeSpace / 2));
                    setCenterOffsetTop(extraTop);
                } else {
                    setCenterOffsetTop(0);
                }
                
                // Sincroniza a página atual para não ficar em um índice inexistente
                if (currentPage >= pages) {
                    const snappedPage = snapToPage(el, pages - 1, pages);
                    setCurrentPage(snappedPage);
                }
            }
        };

        rafId = requestAnimationFrame(() => {
            rafId = requestAnimationFrame(calculatePages);
        });

        return () => cancelAnimationFrame(rafId);
    }, [resolvedSongId, fontSize, effectiveCols, activeRepertoire, displayLyrics, keepStanzaTogether, stageScale, editLayoutTick]);

    const scrollToPage = (page) => {
        if (lyricsViewRef.current) {
            const el = lyricsViewRef.current;
            const safePage = snapToPage(el, page, totalPages);
            setCurrentPage(safePage);
        }
    };

    // Avançar página ou ir para próxima música
    const handleNext = () => {
        if (offScriptSong) {
            setOffScriptSong(null); // Volta pro repertório oficial se der Next num pedido
            setCurrentPage(0);
            return;
        }

        if (currentPage < totalPages - 1) {
            scrollToPage(currentPage + 1);
        } else if (currentIndex < (activeRepertoire?.songIds.length || 1) - 1) {
            setCurrentIndex(i => i + 1);
            setCurrentPage(0);
        }
    };

    // Voltar página ou ir para música anterior (indo direto para a última página dela)
    const handlePrev = () => {
        if (offScriptSong) {
            setOffScriptSong(null); // Volta pro repertório oficial
            setCurrentPage(0);
            return;
        }

        if (currentPage > 0) {
            scrollToPage(currentPage - 1);
        } else if (currentIndex > 0) {
            setCurrentIndex(i => i - 1);
            window._stageComingBack = true;
        }
    };

    // Navegação por teclado
    useEffect(() => {
        const handleKeys = (e) => {
            if (isTeleprompterOpen) return;

            if (isKeyPickerOpen) {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    setIsKeyPickerOpen(false);
                }
                return;
            }

            // Se a busca estiver aberta, ignore setas (deixe o usuário digitar)
            if (isSearchOpen) {
                if (e.key === 'Escape' || e.key === 'F2') {
                    e.preventDefault();
                    setIsSearchOpen(false);
                }
                return;
            }

            if (isEditing) {
                // No modo Acordes, o Escape é tratado pelo handler de acordes (limpa seleção antes de sair)
                if (e.key === 'Escape' && !chordModeRef.current) {
                    exitEditMode();
                }
                if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'd' || e.key === 'D')) {
                    e.preventDefault();
                    setIsDebugMode((prev) => !prev);
                }
                return;
            }

            if (e.key === 'F2' || ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F'))) {
                e.preventDefault();
                setIsSearchOpen(true);
            } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'd' || e.key === 'D')) {
                e.preventDefault();
                setIsDebugMode((prev) => !prev);
            } else if (e.key === 'ArrowRight' || e.key === ' ') {
                handleNext();
            } else if (e.key === 'ArrowLeft') {
                handlePrev();
            } else if (e.key === 'Escape') {
                onClose();
            }
        };
        window.addEventListener('keydown', handleKeys);
        return () => window.removeEventListener('keydown', handleKeys);
    }, [currentPage, totalPages, currentIndex, offScriptSong, isSearchOpen, isKeyPickerOpen, isEditing, currentSong?.id, isTeleprompterOpen]);

    // Atalhos do modo Acordes: ←/→ move (Shift: palavra), Delete remove, Ctrl+Z desfaz, Esc limpa seleção
    useEffect(() => {
        if (!isEditing || !chordMode) return;
        const handleChordKeys = (e) => {
            const tag = e.target?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA') return;

            if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
                e.preventDefault();
                chordUndo();
                return;
            }

            if (e.key === 'Escape') {
                e.preventDefault();
                if (chordSel) setChordSel(null);
                else exitEditMode();
                return;
            }

            if (!chordSel) return;
            const { stanzaIndex, lineIndex, idx } = chordSel;
            const line = editStanzasRef.current[stanzaIndex]?.[lineIndex] ?? '';
            const placement = getChordPlacements(line)[idx];
            if (!placement) {
                setChordSel(null);
                return;
            }

            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault();
                const dir = e.key === 'ArrowRight' ? 1 : -1;
                const plain = plainLyricLine(line);
                let target;
                if (e.shiftKey) {
                    target = dir > 0 ? nextWordStart(plain, placement.offset) : prevWordStart(plain, placement.offset);
                } else {
                    target = Math.max(0, Math.min(plain.length, placement.offset + dir));
                }
                if (target !== placement.offset) chordMoveTo(stanzaIndex, lineIndex, idx, target);
            } else if (e.key === 'Delete' || e.key === 'Backspace') {
                e.preventDefault();
                chordDelete(stanzaIndex, lineIndex, idx);
            }
        };
        window.addEventListener('keydown', handleChordKeys);
        return () => window.removeEventListener('keydown', handleChordKeys);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isEditing, chordMode, chordSel]);

    useEffect(() => {
        return () => {
            if (saveLyricsTimeoutRef.current) clearTimeout(saveLyricsTimeoutRef.current);
        };
    }, []);

    useEffect(() => {
        if (!lyricsViewRef.current) return;
        const el = lyricsViewRef.current;
        snapToPage(el, currentPage, totalPages);
    }, [currentPage, totalPages, effectiveCols, resolvedSongId, isEditing]);

    // Foco automático na busca quando abrir
    useEffect(() => {
        if (isSearchOpen && searchInputRef.current) {
            setSearchSelectedIndex(0);
            setTimeout(() => searchInputRef.current?.focus(), 50);
        } else {
            setSearchQuery('');
            setSearchSelectedIndex(0);
        }
    }, [isSearchOpen]);

    if (!currentSong) return null;

    // Filtro de Busca (título, artista, estilo e trecho da letra)
    const normalizedSearchQuery = normalizeSearchText(searchQuery.trim());
    const filteredSearch = normalizedSearchQuery
        ? songLibrary
              .map((s) => {
                  const titleMatch = normalizeSearchText(s.title).includes(normalizedSearchQuery);
                  const artistMatch = normalizeSearchText(s.artist).includes(normalizedSearchQuery);
                  const styleMatch = normalizeSearchText(s.style).includes(normalizedSearchQuery);
                  const matchedLine =
                      !titleMatch && !artistMatch && !styleMatch
                          ? findMatchingLyricLine(s.lyrics, normalizedSearchQuery)
                          : '';
                  const lyricsMatch = Boolean(matchedLine);
                  if (!titleMatch && !artistMatch && !styleMatch && !lyricsMatch) return null;
                  const rank = titleMatch ? 0 : artistMatch || styleMatch ? 1 : 2;
                  return { song: s, rank, matchedLine };
              })
              .filter(Boolean)
              .sort((a, b) => a.rank - b.rank)
              .slice(0, 10)
        : [];

    const openKeyPicker = () => {
        setDraftKey(currentSong?.key || '');
        setIsKeyPickerOpen(true);
    };

    const draftKeyTrimmed = draftKey.trim();
    const isDraftKeyValid = draftKeyTrimmed === '' || isChordToken(draftKeyTrimmed);

    // Move o tom em semitons (−1/+1) a partir do rascunho, escolhendo bemol ou sustenido pelo destino
    const stepDraftKey = (semitones) => {
        if (!isChordToken(draftKeyTrimmed)) return;
        const sharpName = transposeChordToken(draftKeyTrimmed, semitones, false);
        setDraftKey(transposeChordToken(draftKeyTrimmed, semitones, prefersFlats(sharpName)));
    };

    const handleSaveKey = (e) => {
        if (e) e.preventDefault();
        if (!currentSong?.id || !isDraftKeyValid) return;
        // Ao trocar o tom, os acordes acompanham (transposição de exibição a partir de originalKey)
        updateSong(currentSong.id, songKeyPatch(currentSong, draftKeyTrimmed));
        setIsKeyPickerOpen(false);
    };

    const renderKeyPickerModal = () => {
        if (!isKeyPickerOpen) return null;
        const availableKeys = Array.isArray(keys) && keys.length > 0
            ? keys
            : ['C', 'Cm', 'C#', 'C#m', 'D', 'Dm', 'D#', 'D#m', 'E', 'Em', 'F', 'Fm', 'F#', 'F#m', 'G', 'Gm', 'G#', 'G#m', 'A', 'Am', 'A#', 'A#m', 'B', 'Bm'];

        return (
            <>
                <div
                    className="fixed inset-0 z-[540] bg-black/60 backdrop-blur-[2px]"
                    onClick={() => setIsKeyPickerOpen(false)}
                />
                <form
                    onSubmit={handleSaveKey}
                    className="fixed top-[76px] left-3 right-3 sm:left-6 sm:right-auto sm:w-full sm:max-w-sm bg-slate-900 rounded-2xl border border-white/15 shadow-2xl p-4 z-[550] animate-in slide-in-from-top-3 duration-200"
                >
                    <div className="flex items-center justify-between gap-2 mb-3">
                        <div className="min-w-0">
                            <span className="text-[10px] font-black uppercase tracking-widest text-indigo-400 block">
                                Alterar Tom da Música
                            </span>
                            <h3 className="text-sm font-bold text-white truncate">{currentSong.title}</h3>
                        </div>
                        <button
                            type="button"
                            onClick={() => setIsKeyPickerOpen(false)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
                            title="Fechar (Esc)"
                        >
                            <X size={15} weight="bold" />
                        </button>
                    </div>

                    <div className="grid grid-cols-6 gap-1.5 mb-3">
                        {availableKeys.map((k) => {
                            const selected = draftKey.trim() === k;
                            return (
                                <button
                                    key={k}
                                    type="button"
                                    onClick={() => setDraftKey(k)}
                                    className={`py-1.5 rounded-lg text-xs font-black transition-all border ${
                                        selected
                                            ? 'bg-indigo-600 text-white border-indigo-400 shadow-sm'
                                            : 'bg-white/5 text-slate-300 border-white/10 hover:bg-white/10 hover:text-white'
                                    }`}
                                >
                                    {k}
                                </button>
                            );
                        })}
                    </div>

                    <div className="flex items-center gap-2 mb-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mr-auto">Transpor</span>
                        <button
                            type="button"
                            onClick={() => stepDraftKey(-1)}
                            disabled={!isChordToken(draftKeyTrimmed)}
                            className="px-2.5 py-1.5 rounded-lg text-xs font-black bg-white/5 hover:bg-white/10 text-slate-200 disabled:opacity-30 transition-colors"
                            title="Baixar 1 semitom"
                        >
                            −1
                        </button>
                        <button
                            type="button"
                            onClick={() => stepDraftKey(1)}
                            disabled={!isChordToken(draftKeyTrimmed)}
                            className="px-2.5 py-1.5 rounded-lg text-xs font-black bg-white/5 hover:bg-white/10 text-slate-200 disabled:opacity-30 transition-colors"
                            title="Subir 1 semitom"
                        >
                            +1
                        </button>
                    </div>

                    <div className="flex items-center gap-2 mb-3">
                        <input
                            type="text"
                            value={draftKey}
                            onChange={(e) => setDraftKey(e.target.value)}
                            placeholder="Ou digite um tom (ex: Bb, F#m7)..."
                            className="flex-1 bg-slate-950/80 border border-white/10 focus:border-indigo-500/70 rounded-xl px-3 py-2 text-xs font-bold text-white placeholder-slate-500 outline-none"
                        />
                        {draftKey && (
                            <button
                                type="button"
                                onClick={() => setDraftKey('')}
                                className="px-2.5 py-2 rounded-xl text-[11px] font-bold bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white transition-colors"
                                title="Remover tom"
                            >
                                Limpar
                            </button>
                        )}
                    </div>

                    {!isDraftKeyValid ? (
                    <p className="text-[10px] text-amber-400 font-bold mb-3">
                        Tom inválido. Use A–G com # ou b (ex.: Bb, F#m).
                    </p>
                ) : (
                    <p className="text-[10px] text-slate-400 mb-3">
                        Os acordes da letra são transpostos junto com o tom. O texto salvo não muda.
                    </p>
                )}

                <div className="flex items-center justify-end gap-2 pt-2.5 border-t border-white/10">
                        <button
                            type="button"
                            onClick={() => setIsKeyPickerOpen(false)}
                            className="px-3 py-1.5 rounded-xl text-xs font-bold bg-white/5 hover:bg-white/10 text-slate-300 transition-colors"
                        >
                            Cancelar
                        </button>
                        <button
                            type="submit"
                            disabled={!isDraftKeyValid}
                            className="px-3.5 py-1.5 rounded-xl text-xs font-black uppercase tracking-wider bg-indigo-600 hover:bg-indigo-500 text-white transition-colors flex items-center gap-1.5 shadow-sm disabled:opacity-40"
                        >
                            <Check size={14} weight="bold" />
                            <span>Salvar Tom</span>
                        </button>
                    </div>
                </form>
            </>
        );
    };

    const selectSearchResult = (song) => {
        if (!song) return;
        setOffScriptSong(song);
        setIsSearchOpen(false);
        setCurrentPage(0);
    };

    const renderSearchModal = () => {
        if (!isSearchOpen) return null;
        return (
            <>
                <div
                    className="fixed inset-0 z-[540] bg-black/55 backdrop-blur-[2px]"
                    onClick={() => setIsSearchOpen(false)}
                />
                <div className="fixed top-[76px] right-3 left-3 sm:left-auto sm:right-6 sm:w-full sm:max-w-md bg-slate-900 rounded-2xl border border-white/15 shadow-2xl p-4 z-[550] animate-in slide-in-from-top-3 duration-200">
                    <div className="flex bg-slate-950/80 rounded-xl items-center px-3.5 border border-white/10 focus-within:border-indigo-500/70 transition-colors">
                        <MagnifyingGlass size={18} className="text-slate-400 flex-shrink-0" />
                        <input
                            ref={searchInputRef}
                            type="text"
                            name="stage-search"
                            autoComplete="off"
                            placeholder="Buscar título, artista ou trecho da letra..."
                            value={searchQuery}
                            onChange={(e) => {
                                setSearchQuery(e.target.value);
                                setSearchSelectedIndex(0);
                            }}
                            onKeyDown={(e) => {
                                if (e.key === 'ArrowDown') {
                                    e.preventDefault();
                                    setSearchSelectedIndex((i) =>
                                        filteredSearch.length ? Math.min(i + 1, filteredSearch.length - 1) : 0
                                    );
                                } else if (e.key === 'ArrowUp') {
                                    e.preventDefault();
                                    setSearchSelectedIndex((i) => Math.max(0, i - 1));
                                } else if (e.key === 'Enter') {
                                    e.preventDefault();
                                    const chosen = filteredSearch[searchSelectedIndex] ?? filteredSearch[0];
                                    if (chosen) selectSearchResult(chosen.song);
                                }
                            }}
                            className="bg-transparent border-none text-white outline-none w-full py-3 px-3 placeholder-slate-500 text-sm font-semibold"
                        />
                        {searchQuery && (
                            <button
                                type="button"
                                onClick={() => {
                                    setSearchQuery('');
                                    setSearchSelectedIndex(0);
                                    searchInputRef.current?.focus();
                                }}
                                className="text-slate-500 hover:text-white p-1"
                                title="Limpar busca"
                            >
                                <X size={14} weight="bold" />
                            </button>
                        )}
                    </div>

                    {normalizedSearchQuery.length > 0 && (
                        <ul className="max-h-72 overflow-y-auto space-y-1 pr-1 mt-3 custom-scrollbar">
                            {filteredSearch.map(({ song: s, matchedLine }, idx) => (
                                <li key={s.id}>
                                    <button
                                        type="button"
                                        onClick={() => selectSearchResult(s)}
                                        onMouseEnter={() => setSearchSelectedIndex(idx)}
                                        className={`w-full text-left p-3 rounded-xl transition-all outline-none flex justify-between items-center gap-3 group ${
                                            idx === searchSelectedIndex ? 'bg-white/10 ring-1 ring-indigo-500/40' : 'hover:bg-white/10'
                                        }`}
                                    >
                                        <div className="min-w-0 flex-1">
                                            <div className="text-sm font-bold text-white group-hover:text-amber-400 transition-colors truncate">
                                                {s.title}
                                            </div>
                                            <div className="text-xs text-slate-400 truncate">
                                                {s.artist || 'Desconhecido'}
                                                {s.style ? ` · ${s.style}` : ''}
                                            </div>
                                            {matchedLine && (
                                                <div className="text-[11px] text-indigo-300/90 italic truncate mt-0.5">
                                                    “{matchedLine}”
                                                </div>
                                            )}
                                        </div>
                                        {s.key && (
                                            <div className="text-[11px] text-amber-400 font-bold px-2 py-1 bg-amber-500/15 rounded-md flex-shrink-0">
                                                {s.key}
                                            </div>
                                        )}
                                    </button>
                                </li>
                            ))}
                            {filteredSearch.length === 0 && (
                                <li className="text-center p-4 text-xs font-bold text-slate-400 uppercase tracking-widest">
                                    Nenhuma música encontrada
                                </li>
                            )}
                        </ul>
                    )}

                    <div className="mt-3 pt-2.5 border-t border-white/10 flex items-center justify-between gap-2">
                        <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">
                            Busca por título, artista ou letra
                        </span>
                        <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider bg-white/5 px-2 py-0.5 rounded">
                            F2 / ESC
                        </span>
                    </div>
                </div>
            </>
        );
    };

    // ── Touch handlers para swipe mobile ──
    // touch-action: pan-y no container → browser não captura horizontal → eventos canceláveis
    const initSwipe = (x, y) => {
        touchStartX.current = x;
        touchStartY.current = y;
        swipeLockedH.current = false;
    };

    const moveSwipe = (x, y) => {
        if (touchStartX.current === null) return;
        const deltaX = x - touchStartX.current;
        const deltaY = y - touchStartY.current;
        if (!swipeLockedH.current) {
            if (Math.abs(deltaX) > Math.abs(deltaY) + 5)  swipeLockedH.current = true;
            else if (Math.abs(deltaY) > Math.abs(deltaX) + 5) { touchStartX.current = null; return; }
            else return;
        }

        // Feedback visual amortecido
        setSwipeOffset(deltaX * 0.35);
    };

    const endSwipe = (x, y) => {
        setSwipeOffset(0);
        swipeLockedH.current = false;

        if (touchStartX.current === null) return;
        const deltaX = x - touchStartX.current;
        const deltaY = y - touchStartY.current;
        touchStartX.current = null;
        touchStartY.current = null;
        if (Math.abs(deltaX) < 35 || Math.abs(deltaY) > Math.abs(deltaX)) return;
        if (deltaX < 0) handleNext();
        else            handlePrev();
    };

    // Touch
    const handleTouchStart = (e) => initSwipe(e.touches[0].clientX, e.touches[0].clientY);
    const handleTouchMove = (e) => moveSwipe(e.touches[0].clientX, e.touches[0].clientY);
    const handleTouchEnd  = (e) => endSwipe(e.changedTouches[0].clientX, e.changedTouches[0].clientY);

    // Mouse (desktop / Chrome DevTools)
    const handleMouseDown = (e) => { if (e.button !== 0) return; setIsDragging(true); initSwipe(e.clientX, e.clientY); };
    const handleMouseMove = (e) => { if (!isDragging) return; moveSwipe(e.clientX, e.clientY); };
    const handleMouseUp   = (e) => { if (!isDragging) return; setIsDragging(false); endSwipe(e.clientX, e.clientY); };


    // ────────────────────────────────────────────
    // LAYOUT MOBILE: fluido, sem canvas 1920px
    // ────────────────────────────────────────────
    if (isMobile) {
        // O `fontSize` global (rem) calibra o palco 16:9; no mobile mapeamos para rem legíveis na largura ~360px.
        // Faixa calibrada para ~2 estrofes típicas na altura útil (equivalente ao “2 blocos” do desktop em 2 colunas).
        const MOBILE_FONT_LO = 0.88;
        const MOBILE_FONT_HI = 1.28;
        const MOBILE_LH = 1.55;
        const STAGE_F_MIN = 0.8;
        const STAGE_F_MAX = 4;
        const t = Math.min(1, Math.max(0, (fontSize - STAGE_F_MIN) / (STAGE_F_MAX - STAGE_F_MIN)));
        const mobileFontSize = MOBILE_FONT_LO + t * (MOBILE_FONT_HI - MOBILE_FONT_LO);
        const totalSongs = activeRepertoire?.songIds.length || 1;
        // Com o menu do app oculto no palco, só respiro leve + safe area (o rodapé do palco tem os botões)
        const mobileLyricsPadBottom = 'max(1.25rem, env(safe-area-inset-bottom, 0px))';

        return (
            <div
                ref={mobileContainerRef}
                className="fixed inset-0 z-[500] bg-slate-950 flex flex-col text-white overflow-hidden"
                style={{ touchAction: 'pan-y', cursor: isDragging ? 'grabbing' : 'grab', userSelect: 'none' }}

                onTouchStart={handleTouchStart}
                onTouchMove={handleTouchMove}
                onTouchEnd={handleTouchEnd}
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onMouseLeave={handleMouseUp}
            >
                {/* ── Header Mobile Moderno ── */}
                <header className="flex-shrink-0 bg-slate-900/95 backdrop-blur-md px-3.5 py-2.5 flex items-center justify-between border-b border-white/10 safe-top">
                    <div className="flex flex-col min-w-0 flex-1 pr-2">
                        {activeRepertoire && (
                            <span className="text-indigo-400 text-[10px] font-black uppercase tracking-widest leading-none mb-0.5">
                                {offScriptSong ? '⚡ Fora de Roteiro' : `Música ${currentIndex + 1} de ${totalSongs}`}
                            </span>
                        )}
                        <div className="flex items-center gap-1.5 min-w-0">
                            <h2 className="font-black text-sm sm:text-base leading-tight truncate">
                                {currentSong.title}
                            </h2>
                            <button
                                type="button"
                                onClick={openKeyPicker}
                                className="inline-flex items-baseline gap-1 px-1.5 py-0.5 rounded-md bg-indigo-500/15 hover:bg-indigo-500/30 border border-indigo-500/30 text-indigo-300 flex-shrink-0 transition-colors"
                                title="Alterar Tom"
                            >
                                <span className="text-[9px] uppercase font-bold text-indigo-400/80">Tom</span>
                                <span className="font-black text-[11px]">{currentSong.key || '--'}</span>
                            </button>
                        </div>
                    </div>

                    <div className="flex items-center gap-1 flex-shrink-0">
                        {/* Botão de Busca */}
                        <button
                            onClick={() => setIsSearchOpen(v => !v)}
                            className={`p-1.5 rounded-lg transition-all ${
                                isSearchOpen ? 'bg-indigo-600 text-white' : 'bg-white/10 text-slate-300'
                            }`}
                            title="Buscar Música"
                        >
                            <MagnifyingGlass size={16} weight="bold" />
                        </button>

                        {/* Botão de Editar Música */}
                        {isEditing && (
                            <button
                                type="button"
                                onClick={() => { setChordMode((v) => !v); setChordSel(null); }}
                                className={`px-2 py-1 rounded-lg transition-all text-[11px] font-black uppercase tracking-wider active:scale-95 border ${
                                    chordMode
                                        ? 'bg-indigo-500/30 text-indigo-200 border-indigo-400/60'
                                        : 'bg-white/10 text-slate-200 border-white/10'
                                }`}
                            >
                                {chordMode ? 'Letra' : 'Acordes'}
                            </button>
                        )}
                        <button
                            onClick={() => (isEditing ? exitEditMode() : enterEditMode())}
                            className={`px-2 py-1 rounded-lg transition-all text-[11px] font-black uppercase tracking-wider flex items-center gap-1 active:scale-95 ${
                                isEditing
                                    ? 'bg-amber-400 text-slate-950 ring-2 ring-amber-400/50'
                                    : 'bg-white/10 text-slate-200'
                            }`}
                            title={isEditing ? 'Concluir Edição' : 'Editar Letra'}
                        >
                            {isEditing ? (
                                <>
                                    <Check size={13} weight="bold" />
                                    <span>Salvar</span>
                                </>
                            ) : (
                                <>
                                    <PencilSimple size={13} weight="bold" className="text-amber-400" />
                                    <span>Editar</span>
                                </>
                            )}
                        </button>

                        {/* Controles de Palco */}
                        <button
                            onClick={() => setMobileControlsOpen(v => !v)}
                            className={`p-1.5 rounded-lg transition-all ${
                                mobileControlsOpen ? 'bg-indigo-600 text-white' : 'bg-white/10 text-slate-400'
                            }`}
                            title="Ajustes de Palco"
                        >
                            <SlidersHorizontal size={16} weight="bold" />
                        </button>

                        {/* Fechar */}
                        <button
                            onClick={onClose}
                            className="p-1.5 bg-red-500/10 text-red-400 hover:bg-red-500 hover:text-white rounded-lg border border-red-500/20 active:scale-95 transition-all"
                            title="Sair do Palco"
                        >
                            <X size={16} weight="bold" />
                        </button>
                    </div>
                </header>

                {/* Aviso quando em modo edição no mobile */}
                {isEditing && (
                    <div className="bg-amber-500/20 border-b border-amber-500/30 px-3 py-1.5 flex items-center justify-between text-[11px] text-amber-300 font-bold animate-in fade-in">
                        <span>{chordMode ? '🎸 Toque na letra para inserir acorde · toque num acorde para selecionar' : '✏️ Toque em qualquer linha para editar o texto'}</span>
                        <button onClick={exitEditMode} className="bg-amber-400 text-slate-950 px-2 py-0.5 rounded font-black text-[10px]">
                            Concluir
                        </button>
                    </div>
                )}

                {/* ── Painel de controles mobile ── */}
                {mobileControlsOpen && (
                    <div className="flex-shrink-0 bg-slate-900 border-b border-white/10 px-3 py-2 flex flex-wrap items-center justify-between gap-1.5 animate-in slide-in-from-top-2">
                        {/* Fonte */}
                        <div className="flex items-center gap-0.5 bg-white/5 rounded-lg p-0.5 border border-white/10">
                            <button onClick={() => setFontSize(p => Math.max(0.8, p - 0.2))} className="p-1 hover:bg-white/10 rounded text-slate-300">
                                <Minus size={13} weight="bold" />
                            </button>
                            <span className="text-[11px] font-bold px-1 text-slate-300 min-w-[26px] text-center">{fontSize.toFixed(1)}x</span>
                            <button onClick={() => setFontSize(p => Math.min(4, p + 0.2))} className="p-1 hover:bg-white/10 rounded text-slate-300">
                                <Plus size={13} weight="bold" />
                            </button>
                        </div>

                        {/* Estrofes */}
                        <button
                            type="button"
                            onClick={() => setKeepStanzaTogether((v) => !v)}
                            className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-all ${
                                keepStanzaTogether
                                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
                                    : 'bg-white/5 text-slate-400 border-white/10'
                            }`}
                        >
                            <div className={`w-1.5 h-1.5 rounded-full ${keepStanzaTogether ? 'bg-emerald-400' : 'bg-slate-600'}`} />
                            <span>Estrofes</span>
                        </button>

                        {/* Teleprompter */}
                        <button
                            type="button"
                            onClick={handleOpenTeleprompter}
                            disabled={!activeRepertoire}
                            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-400/30 disabled:opacity-40 disabled:pointer-events-none"
                            title={activeRepertoire ? 'Abrir Teleprompter do repertório' : 'Selecione um repertório para usar o Teleprompter'}
                        >
                            <MonitorPlay size={14} weight="bold" />
                            <span>Teleprompter</span>
                        </button>

                        {/* Tela cheia */}
                        <button
                            onClick={toggleFullscreen}
                            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-white/10 text-slate-300 hover:text-white"
                        >
                            <ArrowsOut size={14} />
                            <span>Tela Cheia</span>
                        </button>
                    </div>
                )}

                {/* ── Área de letra — Paginação horizontal (swipe) ── */}
                <main
                    ref={lyricsViewRef}
                    className={`flex-1 overflow-x-hidden overflow-y-hidden px-4 pt-4 ${isEditing ? 'cursor-text' : ''}`}
                    style={{
                        fontSize: `${mobileFontSize}rem`,
                        lineHeight: String(MOBILE_LH),
                        columnCount: effectiveCols,
                        columnGap: '2rem',
                        columnFill: 'auto',
                        paddingBottom: mobileLyricsPadBottom,
                        touchAction: 'pan-y',
                        transform: `translateX(${swipeOffset}px)`,
                        transition: swipeOffset === 0 ? 'transform 0.3s ease-out' : 'none',
                    }}
                >
                    {formatLyrics(displayLyrics, isEditing)}
                </main>


                {/* Modal de Busca Rápida (Off-Script) e Seletor de Tom */}
                {renderSearchModal()}
                {renderKeyPickerModal()}

                {/* ── Footer Mobile: navegação e indicador ── */}
                <footer className="flex-shrink-0 bg-slate-900/80 backdrop-blur-md px-3 py-1.5 safe-bottom border-t border-white/5">
                    {/* Próxima música */}
                    {nextSong && !offScriptSong && (
                        <p className="text-center text-[9px] text-slate-500 font-bold uppercase tracking-widest mb-1 truncate">
                            A seguir: {nextSong.title}
                        </p>
                    )}
                    <div className="flex items-center justify-between gap-2">
                        <button
                            onClick={handlePrev}
                            disabled={currentPage === 0 && currentIndex === 0 && !offScriptSong}
                            className="flex items-center justify-center gap-1 px-3 py-1.5 bg-white/10 hover:bg-white/20 rounded-xl font-bold text-xs disabled:opacity-30 transition-all active:scale-95 min-w-[92px]"
                        >
                            <CaretLeft size={15} weight="bold" />
                            Anterior
                        </button>

                        {/* Indicador de posição */}
                        <div className="flex flex-col items-center gap-1">
                            {/* Indicador de PÁGINA (dentro da música) */}
                            {totalPages > 1 && (
                                <span className="text-[9px] text-indigo-400 font-black uppercase tracking-wider bg-indigo-500/10 px-2 py-0.5 rounded-full leading-none">
                                    Pág {currentPage + 1}/{totalPages}
                                </span>
                            )}
                            
                            <div className="flex gap-1">
                                {Array.from({ length: Math.min(totalSongs, 7) }).map((_, i) => (
                                    <div
                                        key={i}
                                        className={`rounded-full transition-all duration-300 ${
                                            i === currentIndex
                                                ? 'w-4 h-1.5 bg-indigo-500'
                                                : 'w-1.5 h-1.5 bg-white/20'
                                        }`}
                                    />
                                ))}
                                {totalSongs > 7 && <span className="text-[9px] text-slate-500 self-end">...</span>}
                            </div>
                            <span className="text-[9px] text-slate-500 font-bold tracking-widest leading-none">
                                MÚSICA {currentIndex + 1}/{totalSongs}
                            </span>
                        </div>

                        <button
                            onClick={handleNext}
                            disabled={currentPage >= totalPages - 1 && currentIndex === totalSongs - 1 && !offScriptSong}
                            className="flex items-center justify-center gap-1 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 rounded-xl font-bold text-xs disabled:opacity-30 transition-all active:scale-95 min-w-[92px]"
                        >
                            Próxima
                            <CaretRight size={15} weight="bold" />
                        </button>
                    </div>
                </footer>

                {/* Mesmas regras de estrofes do desktop: evita “sobra” de uma linha no limite do fragmento coluna/página */}
                <style dangerouslySetInnerHTML={{ __html: `
                    .lyric-stanza { margin-bottom: 1.22em; position: relative; }
                    .keep-stanza-together {
                        -webkit-column-break-inside: avoid;
                        break-inside: avoid;
                        page-break-inside: avoid;
                    }
                    .lyric-line { display: block; line-height: ${MOBILE_LH}; min-height: 1.5em; white-space: pre-wrap; word-break: break-word; padding-top: 0.95em; }
                    .chord { color: #4ade80; font-weight: 700; }
                    /* Acorde absoluto: a letra quebra de linha sem o “degrau” do inline-flex */
                    .chord-seg { position: relative; display: inline; }
                    .chord-seg .chord { position: absolute; left: 0; bottom: calc(100% - 0.08em); font-size: 0.78em; line-height: 1; white-space: nowrap; padding-right: 0.45em; }
                    .chord-seg .chord-text { white-space: pre-wrap; word-break: break-word; }
                    .chord-edit-line { position: relative; cursor: text; }
                    .chord-chip { position: relative; cursor: grab; touch-action: none; user-select: none; border-radius: 4px; z-index: 1; }
                    .chord-chip::after { content: ''; position: absolute; inset: -15px -10px; }
                    .chord-chip.is-selected { outline: 2px solid #fbbf24; outline-offset: 2px; }
                    .chord-chip.is-dragging { opacity: 0.75; cursor: grabbing; }
                    [data-off].is-drop-target { background: rgba(99, 102, 241, 0.35); border-radius: 4px; }
                    .chord-popover { position: absolute; z-index: 30; display: flex; flex-direction: column; gap: 2px; }
                    .chord-popover input { width: 104px; background: #0f172a; border: 1px solid rgba(251, 191, 36, 0.6); border-radius: 6px; color: #fff; font-weight: 700; font-size: 13px; padding: 3px 6px; outline: none; }
                    .chord-popover-error { font-size: 10px; color: #f87171; font-weight: 700; }
                    main { column-fill: auto; }
                `}} />
            </div>
        );
    }

    // ────────────────────────────────────────────
    // LAYOUT DESKTOP: canvas 1920×1080 (original)
    // ────────────────────────────────────────────
    return (
        <div className="fixed inset-0 z-[500] bg-slate-950 overflow-hidden flex flex-col text-white">
            
            {/* Header de Controle do Palco Modernizado */}
            <header className="flex-shrink-0 h-[50px] md:h-[54px] bg-slate-900/95 backdrop-blur-md px-4 md:px-5 flex items-center justify-between border-b border-white/10 relative z-20 w-full transition-all">
                <div className="flex items-center gap-3 min-w-0">
                    <div className="flex flex-col min-w-0">
                        {offScriptSong ? (
                            <span className="text-amber-400 text-[10px] font-black uppercase tracking-widest leading-none flex items-center gap-1">
                                <ArrowUUpLeft weight="bold"/> Fora de Roteiro
                            </span>
                        ) : activeRepertoire ? (
                            <span className="text-indigo-400 text-[10px] font-black uppercase tracking-widest leading-none">
                                Música {currentIndex + 1} de {activeRepertoire.songIds.length}
                            </span>
                        ) : (
                            <span className="text-indigo-400 text-[10px] font-black uppercase tracking-widest leading-none flex items-center gap-1">
                                <MusicNotes weight="bold" /> Ensaio Avulso
                            </span>
                        )}
                        <div className="flex items-center gap-2.5 min-w-0">
                            <h2 className={`text-base md:text-lg font-black leading-tight truncate max-w-xs md:max-w-md ${offScriptSong ? 'text-amber-400' : 'text-white'}`}>
                                {currentSong.title}
                            </h2>
                            <button
                                type="button"
                                onClick={openKeyPicker}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/30 border border-indigo-500/30 hover:border-indigo-400/50 text-indigo-300 flex-shrink-0 transition-all active:scale-95"
                                title="Clique para alterar e salvar o Tom"
                            >
                                <span className="text-[9px] uppercase font-bold text-indigo-400/80 leading-none">Tom</span>
                                <span className="font-black text-[11px] leading-none">{currentSong.key || '--'}</span>
                                <PencilSimple size={10} weight="bold" className="text-indigo-400/70" />
                            </button>
                        </div>
                    </div>

                    {offScriptSong && (
                        <button 
                            onClick={() => { setOffScriptSong(null); setCurrentPage(0); }}
                            className="ml-2 px-2.5 py-1.5 bg-amber-500/20 text-amber-400 hover:bg-amber-500 hover:text-white rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 active:scale-95 flex-shrink-0"
                        >
                            <ArrowUUpLeft size={14} weight="bold"/>
                            <span className="hidden md:inline text-xs">Voltar</span>
                        </button>
                    )}
                </div>

                {/* Toolbar de Controles Agrupados */}
                <div className="flex items-center gap-2 md:gap-3">
                    
                    {/* Paginação Compacta */}
                    <div className="flex items-center bg-white/5 rounded-xl p-0.5 border border-white/10 shadow-inner">
                        <button 
                            onClick={handlePrev} 
                            disabled={currentPage === 0 && currentIndex === 0 && !offScriptSong}
                            className="p-1.5 hover:bg-white/10 disabled:opacity-30 rounded-lg transition-all text-slate-300"
                            title="Página Anterior (Seta Esquerda / Espaço)"
                        >
                            <CaretLeft size={16} weight="bold" />
                        </button>
                        <span className="text-xs font-bold px-2 whitespace-nowrap text-slate-300">
                            {currentPage + 1}/{totalPages}
                        </span>
                        <button 
                            onClick={handleNext} 
                            className="p-1.5 hover:bg-white/10 rounded-lg transition-all text-slate-300"
                            title="Próxima Página (Seta Direita / PageDown)"
                        >
                            <CaretRight size={16} weight="bold" />
                        </button>
                    </div>

                    {/* ── BOTÃO DE EDITAR MÚSICA ── */}
                    {isEditing && (
                        <button
                            type="button"
                            onClick={() => { setChordMode((v) => !v); setChordSel(null); }}
                            className={`px-3 py-1.5 rounded-xl transition-all text-xs font-black uppercase tracking-wider flex items-center gap-1.5 active:scale-95 border ${
                                chordMode
                                    ? 'bg-indigo-500/30 text-indigo-200 border-indigo-400/60'
                                    : 'bg-white/10 hover:bg-white/20 text-slate-200 border-white/10'
                            }`}
                            title={chordMode ? 'Voltar à edição da letra' : 'Modo Acordes: posicionar acordes sobre a letra'}
                        >
                            <span>{chordMode ? 'Letra' : 'Acordes'}</span>
                        </button>
                    )}
                    <button 
                        onClick={() => (isEditing ? exitEditMode() : enterEditMode())}
                        className={`px-3 py-1.5 rounded-xl transition-all text-xs font-black uppercase tracking-wider flex items-center gap-1.5 active:scale-95 shadow-sm ${
                            isEditing 
                                ? 'bg-gradient-to-r from-amber-400 to-amber-500 text-slate-950 border border-amber-300 ring-2 ring-amber-400/40 shadow-amber-500/30' 
                                : 'bg-white/10 hover:bg-white/20 text-slate-200 border border-white/10'
                        }`}
                        title={isEditing ? 'Concluir e sair da edição (Esc)' : 'Editar letra — Enter: nova linha · Ctrl+Enter: nova estrofe'}
                    >
                        {isEditing ? (
                            <>
                                <Check size={15} weight="bold" />
                                <span>Concluir</span>
                            </>
                        ) : (
                            <>
                                <PencilSimple size={15} weight="bold" className="text-amber-400" />
                                <span>Editar</span>
                            </>
                        )}
                    </button>

                    {/* Controles de Formatação (Fonte, Colunas, Estrofes) */}
                    <div className="hidden lg:flex items-center gap-1 bg-white/5 rounded-xl p-1 border border-white/10">
                        {/* Ajuste de Fonte */}
                        <div className="flex items-center gap-1 px-1">
                            <button 
                                onClick={() => setFontSize(prev => Math.max(0.8, prev - 0.2))} 
                                className="p-1.5 hover:bg-white/10 rounded-lg transition-colors text-slate-400 hover:text-white"
                                title="Diminuir Fonte"
                            >
                                <Minus size={14} weight="bold" />
                            </button>
                            <span className="text-xs font-bold text-slate-300 min-w-[32px] text-center">
                                {fontSize.toFixed(1)}x
                            </span>
                            <button 
                                onClick={() => setFontSize(prev => Math.min(4, prev + 0.2))} 
                                className="p-1.5 hover:bg-white/10 rounded-lg transition-colors text-slate-400 hover:text-white"
                                title="Aumentar Fonte"
                            >
                                <Plus size={14} weight="bold" />
                            </button>
                        </div>

                        <div className="w-px h-5 bg-white/10 mx-0.5" />

                        {/* Alternar Colunas */}
                        <button 
                            onClick={() => {
                                const nextCols = activeCols === 2 ? 1 : 2;
                                setStageColumnOverride(nextCols);
                            }}
                            className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                                activeCols === 2 
                                    ? 'bg-indigo-600 text-white shadow-xs' 
                                    : 'text-slate-400 hover:text-white hover:bg-white/10'
                            }`}
                            title="Alternar 1 ou 2 Colunas"
                        >
                            <Columns size={15} weight={activeCols === 2 ? "fill" : "regular"} />
                            <span>{activeCols} Col</span>
                        </button>

                        {/* Manter Estrofes Juntas */}
                        <button
                            onClick={() => setKeepStanzaTogether((prev) => !prev)}
                            className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                                keepStanzaTogether 
                                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30' 
                                    : 'text-slate-400 hover:text-white hover:bg-white/10'
                            }`}
                            title="Manter estrofes unidas sem quebra"
                        >
                            <div className={`w-1.5 h-1.5 rounded-full ${keepStanzaTogether ? 'bg-emerald-400' : 'bg-slate-600'}`} />
                            <span>Estrofes</span>
                        </button>
                    </div>

                    {/* Ir para Teleprompter */}
                    <button
                        type="button"
                        onClick={handleOpenTeleprompter}
                        disabled={!activeRepertoire}
                        className="px-3 py-1.5 rounded-xl transition-all text-xs font-black uppercase tracking-wider flex items-center gap-1.5 bg-indigo-500/15 hover:bg-indigo-500/30 text-indigo-300 border border-indigo-500/30 active:scale-95 disabled:opacity-35 disabled:pointer-events-none"
                        title={activeRepertoire ? 'Ir para o Modo Teleprompter' : 'Selecione um repertório para usar o Teleprompter'}
                    >
                        <MonitorPlay size={16} weight="bold" />
                        <span className="hidden xl:inline">Teleprompter</span>
                    </button>

                    {/* Busca Rápida (F2 / CTRL+F) */}
                    <button 
                        onClick={() => setIsSearchOpen(!isSearchOpen)}
                        className={`p-1.5 rounded-xl transition-all ${
                            isSearchOpen ? 'bg-indigo-600 text-white' : 'hover:bg-white/10 text-slate-400 hover:text-white'
                        }`}
                        title="Buscar Música no Palco (F2 ou Ctrl + F)"
                    >
                        <MagnifyingGlass size={18} weight="bold" />
                    </button>

                    {/* Tela Cheia */}
                    <button 
                        onClick={toggleFullscreen}
                        className="p-1.5 hover:bg-white/10 rounded-xl transition-all text-slate-400 hover:text-white"
                        title="Tela Cheia (F11)"
                    >
                        <ArrowsOut size={18} weight="bold" />
                    </button>

                    {/* Fechar Palco */}
                    <button 
                        onClick={onClose}
                        className="p-1.5 bg-red-500/10 text-red-400 hover:bg-red-500 hover:text-white rounded-xl transition-all border border-red-500/20 active:scale-95"
                        title="Sair do Palco (Esc)"
                    >
                        <X size={18} weight="bold" />
                    </button>
                </div>
            </header>

            {/* Banner compacto de edição — uma linha, sem truncar atalhos */}
            {isEditing && (
                <div
                    className="bg-amber-500/15 border-b border-amber-500/30 px-4 py-1 flex items-center gap-3 text-amber-300 text-[11px] font-medium z-10 animate-in slide-in-from-top-1"
                    title={
                        chordMode
                            ? 'Clique para inserir · arraste ou ←/→ para mover · Shift encaixa na palavra · Duplo clique renomeia · Delete remove · Ctrl+Z desfaz'
                            : 'Enter: nova linha · Ctrl+Enter: nova estrofe · Backspace no início: juntar à anterior · Colunas enchem da esquerda para a direita'
                    }
                >
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        <PencilSimple size={13} weight="bold" className="text-amber-400 flex-shrink-0" />
                        {chordMode ? (
                            <span className="truncate">
                                <strong>Acordes</strong>
                                <span className="text-amber-400/80"> · inserir · ←/→ mover · Shift palavra</span>
                            </span>
                        ) : (
                            <span className="truncate">
                                <strong>Editando</strong>
                                <span className="text-amber-400/80"> · Enter linha · Ctrl+Enter estrofe · ⌫ juntar</span>
                                {currentSong?.originalKey && currentSong?.key && currentSong.originalKey !== currentSong.key && (
                                    <span className="ml-1.5 text-amber-200/90">· tom original {currentSong.originalKey}</span>
                                )}
                            </span>
                        )}
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                        {chordMode && (
                            <span className="hidden md:inline text-amber-400/70 whitespace-nowrap">
                                2× clique · Del · Ctrl+Z
                            </span>
                        )}
                        <button
                            onClick={exitEditMode}
                            className="font-black text-slate-950 bg-amber-400 hover:bg-amber-300 px-2.5 py-0.5 rounded-md transition-colors shadow-sm text-[10px] uppercase tracking-wide"
                        >
                            Concluir
                        </button>
                    </div>
                </div>
            )}

            {/* Container do Palco (Área restante) */}
            <div className="flex-1 relative overflow-hidden">
                <div
                    className="absolute left-1/2 top-1/2 font-sans animate-in fade-in duration-300"
                    style={{
                        width: `${BASE_STAGE_WIDTH}px`,
                        height: `${BASE_STAGE_HEIGHT}px`,
                        transform: `translate(-50%, -50%) scale(${stageScale})`,
                        transformOrigin: 'center center',
                    }}
                >
                    <div className="w-full h-full flex flex-col">

            <main
                ref={lyricsViewRef}
                className={`flex-1 overflow-x-hidden overflow-y-hidden py-8 ${isEditing ? 'cursor-text' : ''}`}
                style={{
                    paddingLeft: '64px',
                    paddingRight: '64px',
                    paddingTop: `calc(2rem + ${centerOffsetTop}px)`,
                    paddingBottom: '2rem',
                    fontSize: `${fontSize}rem`,
                    lineHeight: '1.6',
                    columnCount: effectiveCols,
                    columnGap: '64px',
                    columnWidth: effectiveCols === 1 ? '100%' : 'auto',
                    columnFill: 'auto',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    color: '#ffffff',
                }}
            >
                <div style={{ transform: `translateX(-${pageVisualOffset}px)` }}>
                    {formatLyrics(displayLyrics, isEditing)}
                </div>
            </main>

            {/* Rodapé / Progress Indicator */}
            <footer className={`flex-shrink-0 ${totalPages === 1 && !nextSong ? 'h-8' : 'h-16'} flex items-center justify-between px-6 bg-gradient-to-t from-black/50 to-transparent pointer-events-none`}>
                <div className="flex gap-2">
                    {Array.from({ length: totalPages }).map((_, i) => (
                        <div 
                            key={i} 
                            className={`w-2 h-2 rounded-full transition-all duration-300 ${i === currentPage ? 'bg-indigo-500 scale-150 shadow-[0_0_10px_rgba(99,102,241,0.5)]' : 'bg-white/20'}`} 
                        />
                    ))}
                </div>
                
                {nextSong && (
                    <div className="flex flex-col items-end opacity-40">
                        <span className="text-[8px] uppercase font-black tracking-widest">Próxima de {nextSong.artist}</span>
                        <span className="text-xs font-bold leading-none">{nextSong.title}</span>
                    </div>
                )}
            </footer>

            {isDebugMode && (
                <div className="absolute bottom-4 right-6 z-[180] bg-black/70 border border-emerald-400/30 rounded-xl px-3 py-2 text-[11px] font-mono text-emerald-300 pointer-events-none">
                    <div>page: {currentPage + 1}/{totalPages}</div>
                    <div>scrollLeft: {Math.round(debugMetrics.scrollLeft)}</div>
                    <div>step: {Math.round(debugMetrics.step)}</div>
                    <div>maxScrollLeft: {Math.round(debugMetrics.maxScrollLeft)}</div>
                </div>
            )}

            {/* Estilos específicos para o Modo Palco */}
            <style dangerouslySetInnerHTML={{ __html: `
                .lyric-stanza {
                    margin-bottom: 1.6em;
                    position: relative;
                }
                /* Em 1 coluna: evita cortar estrofe entre páginas do scroll. Em 2 colunas a classe não é aplicada — o texto preenche col. 1 e depois col. 2. */
                .keep-stanza-together {
                    break-inside: avoid;
                    -webkit-column-break-inside: avoid;
                    page-break-inside: avoid;
                }
                .lyric-line {
                    display: block;
                    line-height: 1.6;
                    min-height: 1.6em; /* Garante altura para linhas vazias */
                    white-space: pre-wrap;
                    word-break: break-word;
                    padding-top: 0.95em; /* espaço para o acorde acima da 1ª linha */
                }
                .chord {
                    color: #4ade80;
                    font-weight: 700;
                    font-family: inherit;
                }
                /* Acorde absoluto: a letra quebra de linha sem o “degrau” do inline-flex */
                .chord-seg {
                    position: relative;
                    display: inline;
                }
                .chord-seg .chord {
                    position: absolute;
                    left: 0;
                    bottom: calc(100% - 0.08em);
                    font-size: 0.78em;
                    line-height: 1;
                    white-space: nowrap;
                    padding-right: 0.45em;
                }
                .chord-seg .chord-text {
                    white-space: pre-wrap;
                    word-break: break-word;
                }
                .chord-edit-line { position: relative; cursor: text; }
                .chord-chip { position: relative; cursor: grab; touch-action: none; user-select: none; border-radius: 4px; z-index: 1; }
                .chord-chip::after { content: ''; position: absolute; inset: -15px -10px; }
                .chord-chip.is-selected { outline: 2px solid #fbbf24; outline-offset: 2px; }
                .chord-chip.is-dragging { opacity: 0.75; cursor: grabbing; }
                [data-off].is-drop-target { background: rgba(99, 102, 241, 0.35); border-radius: 4px; }
                .chord-popover { position: absolute; z-index: 30; display: flex; flex-direction: column; gap: 2px; }
                .chord-popover input {
                    width: 104px;
                    background: #0f172a;
                    border: 1px solid rgba(251, 191, 36, 0.6);
                    border-radius: 6px;
                    color: #fff;
                    font-weight: 700;
                    font-size: 13px;
                    padding: 3px 6px;
                    outline: none;
                }
                .chord-popover-error { font-size: 10px; color: #f87171; font-weight: 700; }
                main {
                    column-fill: auto;
                }
            `}} />
                    </div>
                </div>
            </div>

            {/* Modal de Busca Rápida (Off-Script) e Seletor de Tom fora da escala do palco */}
            {renderSearchModal()}
            {renderKeyPickerModal()}
        </div>
    );
};

export default StageMode;
