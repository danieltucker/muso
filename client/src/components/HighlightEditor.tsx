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
  /** uploaded-image tokens → cyan highlight (@name mentions) */
  imgNames: Set<string>;
  /** autocomplete entries offered while typing {{… or @… */
  suggestions: Suggestion[];
}

/** Backdrop tokenizer: {{variables}} and @image mentions. */
const TOKEN_RE = /\{\{\s*[A-Za-z0-9_-]+\s*\}\}|(^|[^\w])@([A-Za-z0-9][A-Za-z0-9_-]*)/g;
const CARET_VAR_RE = /\{\{\s*([A-Za-z0-9_-]*)$/;
const CARET_MENTION_RE = /(^|[^\w])@([A-Za-z0-9_-]*)$/;

interface AcState {
  kind: 'var' | 'image';
  /** index in the value where the inserted/replaced text begins */
  start: number;
  query: string;
  index: number;
}

/**
 * A textarea with a synced backdrop layer that highlights {{variables}} (yellow)
 * and @image mentions (cyan), plus autocomplete for both. The textarea text is
 * transparent (caret stays visible); all visible glyphs come from the backdrop,
 * which must share identical metrics with the textarea.
 */
export default function HighlightEditor({ value, onChange, placeholder, varNames, imgNames, suggestions }: Props) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const pendingCaret = useRef<number | null>(null);
  const [ac, setAc] = useState<AcState | null>(null);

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
    const before = ta.value.slice(0, pos);

    const varMatch = before.match(CARET_VAR_RE);
    if (varMatch) {
      setAc({ kind: 'var', start: pos - varMatch[0].length, query: varMatch[1], index: 0 });
      return;
    }
    const mentionMatch = before.match(CARET_MENTION_RE);
    if (mentionMatch) {
      const lead = mentionMatch[1] ?? '';
      // Insertion starts at the '@' itself (the lead character stays put).
      setAc({ kind: 'image', start: pos - (mentionMatch[0].length - lead.length), query: mentionMatch[2], index: 0 });
      return;
    }
    setAc(null);
  }

  const matches = useMemo(() => {
    if (!ac) return [];
    const q = ac.query.toLowerCase();
    return suggestions
      .filter((s) => s.kind === ac.kind && s.name.toLowerCase().includes(q) && s.name !== ac.query)
      .slice(0, 8);
  }, [ac, suggestions]);

  function accept(name: string) {
    const ta = textareaRef.current;
    if (!ta || !ac) return;
    const pos = ta.selectionStart ?? value.length;
    let next: string;
    let caret: number;
    if (ac.kind === 'var') {
      next = value.slice(0, ac.start) + `{{${name}}}` + value.slice(pos);
      caret = ac.start + name.length + 4; // {{name}}
    } else {
      next = value.slice(0, ac.start) + `@${name}` + value.slice(pos);
      caret = ac.start + name.length + 1; // @name
    }
    onChange(next);
    pendingCaret.current = caret;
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
  for (const match of value.matchAll(TOKEN_RE)) {
    const start = match.index;
    if (start > lastIndex) parts.push(value.slice(lastIndex, start));
    if (match[0].startsWith('{{')) {
      const token = match[0].replace(/[{}\s]/g, '');
      const cls = imgNames.has(token)
        ? 'img-highlight'
        : varNames.has(token)
          ? 'var-highlight'
          : 'var-highlight-unknown';
      parts.push(
        <mark className={cls} key={`${start}-${token}`}>
          {match[0]}
        </mark>
      );
    } else {
      // Mention branch: m[1] is the (optional) lead character, m[2] the token.
      if (match[1]) parts.push(match[1]);
      const token = match[2];
      parts.push(
        <mark className={imgNames.has(token) ? 'img-highlight' : 'var-highlight-unknown'} key={`${start}-${token}`}>
          {`@${token}`}
        </mark>
      );
    }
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
              <code>{s.kind === 'var' ? `{{${s.name}}}` : `@${s.name}`}</code>
              <span className={`ac-kind ${s.kind}`}>{s.kind === 'image' ? 'image' : 'variable'}</span>
              {s.hint && <span className="ac-hint">{s.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
