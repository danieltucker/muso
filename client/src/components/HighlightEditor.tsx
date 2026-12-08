import { useEffect, useRef } from 'react';

interface Props {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}

const VAR_RE = /\{\{\s*[A-Za-z0-9_-]+\s*\}\}/g;

/**
 * A textarea with a synced backdrop layer that highlights {{variable}} tokens.
 * The textarea text is transparent (caret stays visible); all visible glyphs
 * come from the backdrop, which must share identical metrics with the textarea.
 */
export default function HighlightEditor({ value, onChange, placeholder }: Props) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);

  // Keep the backdrop scrolled in sync when the value changes programmatically.
  useEffect(() => {
    const ta = textareaRef.current;
    const bd = backdropRef.current;
    if (ta && bd) bd.scrollTop = ta.scrollTop;
  }, [value]);

  function syncScroll() {
    const ta = textareaRef.current;
    const bd = backdropRef.current;
    if (ta && bd) {
      bd.scrollTop = ta.scrollTop;
      bd.scrollLeft = ta.scrollLeft;
    }
  }

  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  for (const match of value.matchAll(VAR_RE)) {
    const start = match.index;
    if (start > lastIndex) parts.push(value.slice(lastIndex, start));
    parts.push(
      <mark className="var-highlight" key={`${start}-${match[0]}`}>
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
        placeholder={placeholder}
        spellCheck={false}
      />
    </div>
  );
}
