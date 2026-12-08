import { useEffect, useMemo, useRef, useState } from 'react';

export interface Suggestion {
  name: string;
  kind: 'var' | 'image';
  hint?: string;
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** variable names → yellow highlight */
  varNames: Set<string>;
  /** uploaded-image tokens → cyan highlight */
  imgNames: Set<string>;
  /** autocomplete entries offered while typing {{… */
  suggestions: Suggestion[];
}

const VAR_RE = /\{\{\s*[A-Za-z0-9_-]+\s*\}\}/g;
const CARET_QUERY_RE = /\{\{\s*([A-Za-z0-9_-]*)$/;

/**
 * A textarea with a synced backdrop layer that highlights {{variable}} and
 * {{imageToken}} tokens, plus a {{-triggered autocomplete for both.
 * The textarea text is transparent (caret stays visible); all visible glyphs
 * come from the backdrop, which must share identical metrics with the textarea.
 */
export default function HighlightEditor({ value, onChange, placeholder, varNames, imgNames, suggestions }: Props) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const pendingCaret = useRef<number | null>(null);
  const [ac, setAc] = useState<{ start: number; query: string; index: number } | null>(null);

  // Keep the backdrop scrolled in sync when the value changes programmatically.
  useEffect(() => {
    const ta = textareaRef.current;
    const bd = backdropRef.current;
    if (ta && bd) bd.scrollTop = ta.scrollTop;
  }, [value]);

  // Restore the caret after an autocomplete insertion.
  useEffect(() => {
    if (pendingCaret.current !== null && textareaRef.current) {
      const pos = pendingCaret.current;
      textareaRef.current.selectionStart = pos;
      textareaRef.current.selectionEnd = pos;
      textareaRef.current.focus();
      pendingCaret.current = null;
    }
  });

  function syncScroll() {
    const ta = textareaRef.current;
    const bd = backdropRef.current;
    if (ta && bd) {
      bd.scrollTop = ta.scrollTop;
      bd.scrollLeft = ta.scrollLeft;
    }
  }

  function detectQuery() {
    const ta = textareaRef.current;
    if (!ta) return;
    const pos = ta.selectionStart ?? 0;
    const match = ta.value.slice(0, pos).match(CARET_QUERY_RE);
    if (match) {
      setAc({ start: pos - match[0].length, query: match[1], index: 0 });
    } else {
      setAc(null);
    }
  }

  const matches = useMemo(() => {
    if (!ac) return [];
    const q = ac.query.toLowerCase();
    return suggestions
      .filter((s) => s.name.toLowerCase().includes(q) && s.name !== ac.query)
      .slice(0, 8);
  }, [ac, suggestions]);

  function accept(name: string) {
    const ta = textareaRef.current;
    if (!ta || !ac) return;
    const pos = ta.selectionStart ?? value.length;
    onChange(value.slice(0, ac.start) + `{{${name}}}` + value.slice(pos));
    pendingCaret.current = ac.start + name.length + 4; // {{name}}
    setAc(null);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (!ac || !matches.length) {
      if (e.key === 'Escape') setAc(null);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setAc({ ...ac, index: (ac.index + 1) % matches.length });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setAc({ ...ac, index: (ac.index - 1 + matches.length) % matches.length });
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      accept(matches[ac.index]?.name ?? matches[0].name);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setAc(null);
    }
  }

  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  for (const match of value.matchAll(VAR_RE)) {
    const start = match.index;
    if (start > lastIndex) parts.push(value.slice(lastIndex, start));
    const token = match[0].replace(/[{}\s]/g, '');
    const cls = imgNames.has(token) ? 'img-highlight' : varNames.has(token) ? 'var-highlight' : 'var-highlight-unknown';
    parts.push(
      <mark className={cls} key={`${start}-${token}`}>
        {match[0]}
      </mark>
    );
    lastIndex = start + match[0].length;
  }
  parts.push(value.slice(lastIndex));

  return (
    <div className="highlight-editor">
      <div className="highlight-backdrop" ref={backdropRef} aria-hidden="true">
        {parts}
        {'\n'}
      </div>
      <textarea
        ref={textareaRef}
        className="highlight-input"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onScroll={syncScroll}
        onSelect={detectQuery}
        onClick={detectQuery}
        onKeyDown={onKeyDown}
        onBlur={() => setTimeout(() => setAc(null), 150)}
        placeholder={placeholder}
        spellCheck={false}
      />
      {ac && matches.length > 0 && (
        <div className="ac-list">
          {matches.map((s, i) => (
            <button
              type="button"
              key={`${s.kind}-${s.name}`}
              className={`ac-item ${i === ac.index ? 'active' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                accept(s.name);
              }}
            >
              <code>{`{{${s.name}}}`}</code>
              <span className={`ac-kind ${s.kind}`}>{s.kind === 'image' ? 'image' : 'variable'}</span>
              {s.hint && <span className="ac-hint">{s.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
