import React, { useRef, useState } from 'react';
import { splitChordSegments, plainLyricLine, snapToWordStart, normalizeChordInput, chordSegmentFlowStyle, chordSegmentDisplayText } from '../services/chordUtils';

const DRAG_THRESHOLD_PX = 4;

/**
 * Quando o ponto cai fora do texto (antes do começo ou depois do fim da linha),
 * usa o bloco horizontalmente mais próximo da mesma linha.
 */
function nearestOffset(x, lineEl) {
  let best = null;
  let bestDist = Infinity;
  for (const host of lineEl.querySelectorAll('[data-off]')) {
    const r = host.getBoundingClientRect();
    const base = Number(host.dataset.off) || 0;
    const len = host.textContent.replace(/\u00A0/g, '').length;
    let dist;
    let off;
    if (x < r.left) {
      dist = r.left - x;
      off = base;
    } else if (x > r.right) {
      dist = x - r.right;
      off = base + len;
    } else {
      dist = 0;
      off = base + Math.round(((x - r.left) / (r.width || 1)) * len);
    }
    if (dist < bestDist) {
      best = off;
      bestDist = dist;
    }
  }
  return best;
}

/** Posição (offset na letra) sob um ponto da tela, a partir dos blocos marcados com data-off. */
function offsetAtPoint(x, y, lineEl) {
  let node = null;
  let nodeOffset = 0;
  if (document.caretRangeFromPoint) {
    const range = document.caretRangeFromPoint(x, y);
    if (range) {
      node = range.startContainer;
      nodeOffset = range.startOffset;
    }
  } else if (document.caretPositionFromPoint) {
    const pos = document.caretPositionFromPoint(x, y);
    if (pos) {
      node = pos.offsetNode;
      nodeOffset = pos.offset;
    }
  }
  if (!node) return nearestOffset(x, lineEl);

  const start = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
  const host = start?.closest?.('[data-off]');
  if (!host || !lineEl.contains(host)) return nearestOffset(x, lineEl);

  const base = Number(host.dataset.off) || 0;
  const text = host.textContent.replace(/\u00A0/g, '');
  if (!text) return base;
  if (node.nodeType === Node.TEXT_NODE) return base + Math.min(nodeOffset, text.length);
  return base + (nodeOffset > 0 ? text.length : 0);
}

/** Bloco de letra sob um ponto da tela (ignora o próprio acorde arrastado, que tem pointer-events none). */
function blockAtPoint(x, y, lineEl) {
  const el = document.elementFromPoint(x, y);
  const host = el?.closest?.('[data-off]');
  return host && lineEl.contains(host) ? host : null;
}

/**
 * Uma linha da letra no modo Acordes.
 * - Clique na letra: abre campo para inserir acorde naquela posição.
 * - Clique num acorde: seleciona (depois ←/→, Delete e Ctrl+Z são tratados pelo palco).
 * - Duplo clique num acorde: renomeia.
 * - Arrastar um acorde: move dentro da mesma linha. Shift ao soltar encaixa no início da palavra.
 */
export default function ChordEditLine({
  stanzaIndex,
  lineIndex,
  line,
  selectedIdx,
  onSelect,
  onInsert,
  onRename,
  onMove,
}) {
  const lineRef = useRef(null);
  const dragRef = useRef(null);
  const movedRef = useRef(false);
  const [popover, setPopover] = useState(null);

  const segments = splitChordSegments(line);

  const getScale = () => {
    const el = lineRef.current;
    if (!el || !el.offsetWidth) return 1;
    return el.getBoundingClientRect().width / el.offsetWidth;
  };

  const openPopover = (e, props) => {
    const el = lineRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const left = Math.max(0, (e.clientX - rect.left) / getScale());
    setPopover({ ...props, left, top: el.offsetHeight + 2, error: false });
  };

  const submitPopover = () => {
    if (!popover) return;
    const name = normalizeChordInput(popover.value);
    if (!name) {
      setPopover((p) => ({ ...p, error: true }));
      return;
    }
    if (popover.mode === 'new') onInsert(stanzaIndex, lineIndex, popover.offset, name);
    else onRename(stanzaIndex, lineIndex, popover.idx, name);
    setPopover(null);
  };

  const handleChipPointerDown = (e, idx) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const chordEl = e.currentTarget;
    const lineEl = lineRef.current;
    if (!lineEl) return;

    const drag = {
      idx,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
      chordEl,
      scale: getScale(),
      dropEl: null,
    };
    dragRef.current = drag;
    movedRef.current = false;

    const handlePointerMove = (ev) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = ev.clientX - d.startX;
      if (!d.active) {
        if (Math.hypot(dx, ev.clientY - d.startY) < DRAG_THRESHOLD_PX) return;
        d.active = true;
        movedRef.current = true;
        d.chordEl.classList.add('is-dragging');
        d.chordEl.style.pointerEvents = 'none';
      }
      d.chordEl.style.transform = `translateX(${dx / d.scale}px)`;
      const target = blockAtPoint(ev.clientX, ev.clientY, lineEl);
      if (d.dropEl && d.dropEl !== target) d.dropEl.classList.remove('is-drop-target');
      if (target) target.classList.add('is-drop-target');
      d.dropEl = target;
    };

    const finish = (ev, cancelled) => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      const d = dragRef.current;
      dragRef.current = null;
      if (!d) return;

      // Calcula o destino antes de restaurar o acorde (ele ainda está sob o ponteiro)
      let offset = null;
      if (d.active && !cancelled) {
        offset = offsetAtPoint(ev.clientX, ev.clientY, lineEl);
        if (offset !== null && ev.shiftKey) offset = snapToWordStart(plainLyricLine(line), offset);
      }

      d.chordEl.classList.remove('is-dragging');
      d.chordEl.style.pointerEvents = '';
      d.chordEl.style.transform = '';
      if (d.dropEl) d.dropEl.classList.remove('is-drop-target');

      if (offset !== null) onMove(stanzaIndex, lineIndex, d.idx, offset);
    };

    const onUp = (ev) => finish(ev, false);
    const onCancel = (ev) => finish(ev, true);

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  const handleChipClick = (e, idx) => {
    e.stopPropagation();
    if (movedRef.current) {
      movedRef.current = false;
      return;
    }
    onSelect(stanzaIndex, lineIndex, idx);
  };

  const handleChipDoubleClick = (e, idx, chord) => {
    e.stopPropagation();
    openPopover(e, { mode: 'rename', idx, value: chord });
  };

  const handleLineClick = (e) => {
    if (e.target.closest('.chord-chip') || e.target.closest('.chord-popover')) return;
    if (movedRef.current) {
      movedRef.current = false;
      return;
    }
    onSelect(stanzaIndex, lineIndex, null);
    const plain = plainLyricLine(line);
    let offset = offsetAtPoint(e.clientX, e.clientY, lineRef.current) ?? plain.length;
    if (e.shiftKey) offset = snapToWordStart(plain, offset);
    openPopover(e, { mode: 'new', offset, value: '' });
  };

  const nodes = [];
  let offset = 0;
  let chordIdx = 0;
  segments.forEach((seg, i) => {
    const at = offset;
    offset += seg.text.length;
    if (seg.chord === null) {
      nodes.push(<span key={i} data-off={at}>{seg.text}</span>);
      return;
    }
    const idx = chordIdx++;
    const selected = selectedIdx === idx;
    const chordText = chordSegmentDisplayText(seg.chord, seg.text);
    nodes.push(
      <span key={i} className="chord-seg" style={chordSegmentFlowStyle(seg.chord, seg.text)}>
        <span
          className={`chord chord-chip${selected ? ' is-selected' : ''}`}
          onPointerDown={(e) => handleChipPointerDown(e, idx)}
          onClick={(e) => handleChipClick(e, idx)}
          onDoubleClick={(e) => handleChipDoubleClick(e, idx, seg.chord)}
          title="Arraste para mover · clique para selecionar · duplo clique para editar"
        >
          {seg.chord}
        </span>
        <span className="chord-text" data-off={at}>{chordText}</span>
      </span>
    );
  });
  if (nodes.length === 0) nodes.push(<span key="empty" data-off={0}>{'\u00A0'}</span>);

  return (
    <div
      ref={lineRef}
      data-stanza={stanzaIndex}
      data-line={lineIndex}
      className="lyric-line chord-edit-line"
      onClick={handleLineClick}
    >
      {nodes}
      {popover && (
        <form
          className="chord-popover"
          style={{ left: popover.left, top: popover.top }}
          onSubmit={(e) => {
            e.preventDefault();
            submitPopover();
          }}
        >
          <input
            autoFocus
            value={popover.value}
            placeholder="Ex: Am7"
            spellCheck={false}
            onChange={(e) => setPopover((p) => ({ ...p, value: e.target.value, error: false }))}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setPopover(null);
              }
            }}
            onBlur={() => setPopover(null)}
          />
          {popover.error && <span className="chord-popover-error">Acorde inválido</span>}
        </form>
      )}
    </div>
  );
}
