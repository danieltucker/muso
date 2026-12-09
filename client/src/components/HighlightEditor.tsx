import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { TRAIT_GROUPS } from '../lib/traits';

export interface Suggestion {
  name: string;
  kind: 'var' | 'image';
  hint?: string;
}

export type ParamKey = 'aspectRatio' | 'resolution' | 'quality';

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
  /** current output params, shown in the / menu */
  params?: Record<ParamKey, string>;
  /** slash menu: create a new variable */
  onNewVariable?: () => void;
  /** slash menu: set an output parameter */
  onSetParam?: (key: ParamKey, value: string) => void;
}

/** Backdrop tokenizer: {{variables}} and @image mentions. */
const TOKEN_RE = /\{\{\s*[A-Za-z0-9_-]+\s*\}\}|(^|[^\w])@([A-Za-z0-9][A-Za-z0-9_-]*)/g;
const CARET_VAR_RE = /\{\{\s*([A-Za-z0-9_-]*)$/;
const CARET_MENTION_RE = /(^|[^\w])@([A-Za-z0-9_-]*)$/;
/** slash command trigger: '/' at the start or after whitespace, followed by a query */
const CARET_SLASH_RE = /(^|\s)\/([A-Za-z-]*)$/;

const PARAM_VALUES: Record<ParamKey, string[]> = {
  resolution: ['1K', '1.5K', '2K', '2.5K', '3.5K', '4K', '8K', 'auto'],
  aspectRatio: ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9', '1:4', '4:1', '1:8', '8:1', 'auto'],
  quality: ['low', 'medium', 'high', 'auto'],
};

const PARAM_LABELS: Record<ParamKey, string> = {
  resolution: 'Resolution',
  aspectRatio: 'Aspect ratio',
  quality: 'Quality',
};

type SlashView = 'root' | ParamKey;

interface SlashState {
  /** index of the '/' in the value */
  start: number;
  query: string;
  view: SlashView;
  index: number;
}

type SlashItem =
  | { kind: 'new-variable'; label: string; hint: string }
  | { kind: 'param'; key: ParamKey; label: string; hint: string }
  | { kind: 'back'; label: string }
  | { kind: 'value'; key: ParamKey; value: string; label: string }
  | { kind: 'var'; name: string; hint?: string }
  | { kind: 'image'; name: string; hint?: string }
  | { kind: 'trait'; label: string; insert: string };

interface AcState {
  kind: 'var' | 'image';
  start: number;
  query: string;
  index: number;
}

/** Measure the caret's position inside the textarea using a mirror div (Confluence-style anchoring). */
function measureCaret(ta: HTMLTextAreaElement, position: number): { top: number; left: number; lineHeight: number } {
  const cs = getComputedStyle(ta);
  const mirror = document.createElement('div');
  const props = [
    'boxSizing', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
    'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing',
    'wordSpacing', 'textIndent', 'textTransform', 'whiteSpace', 'overflowWrap', 'wordBreak',
  ] as const;
  for (const p of props) {
    (mirror.style as unknown as Record<string, string>)[p] = cs[p];
  }
  mirror.style.position = 'absolute';
  mirror.style.visibility = 'hidden';
  mirror.style.pointerEvents = 'none';
  mirror.style.top = '0';
  mirror.style.left = '0';
  mirror.style.border = '0';
  mirror.style.width = `${ta.clientWidth}px`;
  mirror.style.height = 'auto';

  const text = ta.value;
  mirror.appendChild(document.createTextNode(text.slice(0, position)));
  const marker = document.createElement('span');
  marker.textContent = '\u200b';
  mirror.appendChild(marker);
  mirror.appendChild(document.createTextNode(text.slice(position)));

  (ta.offsetParent || document.body).appendChild(mirror);
  const top = marker.offsetTop;
  const left = marker.offsetLeft;
  mirror.remove();

  const lineHeight = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.4;
  return { top, left, lineHeight };
}

/**
 * A textarea with a synced backdrop layer that highlights {{variables}} (yellow)
 * and @image mentions (cyan). Autocomplete fires on {{ and @; typing / opens a
 * Confluence-style command menu for variables, image mentions and output params.
 * Menus float at the caret — they never push the layout around.
 * The textarea text is transparent (caret stays visible); all visible glyphs
 * come from the backdrop, which must share identical metrics with the textarea.
 */
export default function HighlightEditor({
  value,
  onChange,
  placeholder,
  varNames,
  imgNames,
  suggestions,
  params,
  onNewVariable,
  onSetParam,
}: Props) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const pendingCaret = useRef<number | null>(null);
  const [ac, setAc] = useState<AcState | null>(null);
  const [slash, setSlash] = useState<SlashState | null>(null);
  const [menuPos, setMenuPos] = useState<{ top?: number; bottom?: number; left: number } | null>(null);

  const menuOpen = Boolean(ac || slash);

  // Grow the editor box with its content: every extra line makes it taller
  // (up to 80% of the viewport), so typed text is never hidden in an inner
  // scroll. The backdrop follows because the textarea fills the box.
  useLayoutEffect(() => {
    const ta = textareaRef.current;
    const editor = editorRef.current;
    if (!ta || !editor) return;
    const max = Math.round(window.innerHeight * 0.8);
    // +2px for the editor's 1px borders (border-box sizing).
    editor.style.minHeight = `${Math.min(ta.scrollHeight + 2, max)}px`;
  }, [value]);

  // Anchor the floating menu to the caret line (Confluence-style) — never in
  // flow, so opening it never moves the page around.
  useLayoutEffect(() => {
    const ta = textareaRef.current;
    const editor = editorRef.current;
    if (!ta || !editor || !menuOpen) {
      setMenuPos(null);
      return;
    }
    const pos = ta.selectionStart ?? ta.value.length;
    const { top, left, lineHeight } = measureCaret(ta, pos);
    const caretY = top - ta.scrollTop;
    const editorH = editor.clientHeight;
    const maxLeft = Math.max(4, editor.clientWidth - 300);
    const clampedLeft = Math.max(4, Math.min(left - ta.scrollLeft, maxLeft));
    const below = caretY < editorH * 0.55;
    setMenuPos(
      below
        ? { top: caretY + lineHeight + 4, left: clampedLeft }
        : { bottom: Math.max(4, editorH - caretY + 4), left: clampedLeft }
    );
  }, [ac, slash, value, menuOpen]);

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
      setSlash(null);
      return;
    }
    const mentionMatch = before.match(CARET_MENTION_RE);
    if (mentionMatch) {
      const lead = mentionMatch[1] ?? '';
      setAc({ kind: 'image', start: pos - (mentionMatch[0].length - lead.length), query: mentionMatch[2], index: 0 });
      setSlash(null);
      return;
    }
    const slashMatch = before.match(CARET_SLASH_RE);
    if (slashMatch) {
      const lead = slashMatch[1] ?? '';
      const start = pos - (slashMatch[0].length - lead.length);
      setAc(null);
      setSlash((prev) =>
        prev ? { ...prev, query: slashMatch[2], index: 0 } : { start, query: slashMatch[2], view: 'root', index: 0 }
      );
      return;
    }
    setAc(null);
    setSlash(null);
  }

  const acMatches = useMemo(() => {
    if (!ac) return [];
    const q = ac.query.toLowerCase();
    return suggestions
      .filter((s) => s.kind === ac.kind && s.name.toLowerCase().includes(q) && s.name !== ac.query)
      .slice(0, 8);
  }, [ac, suggestions]);

  /** Flat, grouped slash-menu items for the current view (render order = keyboard order). */
  const slashGroups = useMemo(() => {
    if (!slash) return [] as { title: string; items: SlashItem[] }[];
    const q = slash.query.toLowerCase();

    if (slash.view !== 'root') {
      // Strip the command word so "/resolution4" still filters to 4K.
      const view = slash.view;
      const filtered = q.replace(view === 'aspectRatio' ? 'aspect' : view, '');
      const values = PARAM_VALUES[view].filter((v) => v.includes(filtered));
      const items: SlashItem[] = [
        { kind: 'back', label: '‹ All commands' },
        ...values.map((v) => ({
          kind: 'value' as const,
          key: view,
          value: v,
          label: v === 'auto' ? 'Auto' : v,
        })),
      ];
      return [{ title: PARAM_LABELS[view], items }];
    }

    const groups: { title: string; items: SlashItem[] }[] = [];

    const vars = suggestions
      .filter((s) => s.kind === 'var' && s.name.toLowerCase().includes(q))
      .map((s) => ({ kind: 'var' as const, name: s.name, hint: s.hint }));
    const newVarItem: SlashItem = { kind: 'new-variable', label: 'New variable…', hint: 'create a {{variable}}' };
    const varItems: SlashItem[] = [];
    if (onNewVariable && (!q || 'new variable'.includes(q))) varItems.push(newVarItem);
    varItems.push(...vars);
    if (varItems.length) groups.push({ title: 'Variables', items: varItems });

    const imgs = suggestions
      .filter((s) => s.kind === 'image' && (s.name.toLowerCase().includes(q) || (s.hint ?? '').toLowerCase().includes(q)))
      .map((s) => ({ kind: 'image' as const, name: s.name, hint: s.hint }));
    if (imgs.length) groups.push({ title: 'Reference images', items: imgs });

    const paramItems: SlashItem[] = (Object.keys(PARAM_VALUES) as ParamKey[])
      .filter((key) => PARAM_LABELS[key].toLowerCase().includes(q) || key.toLowerCase().includes(q))
      .map((key) => ({
        kind: 'param' as const,
        key,
        label: PARAM_LABELS[key],
        hint: params?.[key] && params[key] !== 'auto' ? `now: ${params[key]}` : 'now: Auto',
      }));
    if (paramItems.length) groups.push({ title: 'Output', items: paramItems });

    // Predefined fragments (styles, light, camera, mood). A group title match
    // shows the whole group; otherwise individual labels/inserts filter.
    for (const group of TRAIT_GROUPS) {
      const titleHit = group.title.toLowerCase().includes(q);
      const items: SlashItem[] = group.traits
        .filter(
          (t) =>
            titleHit || t.label.toLowerCase().includes(q) || t.insert.toLowerCase().includes(q)
        )
        .map((t) => ({ kind: 'trait' as const, label: t.label, insert: t.insert }));
      if (items.length) groups.push({ title: group.title, items });
    }

    return groups;
  }, [slash, suggestions, params, onNewVariable]);

  const slashItems = useMemo(() => slashGroups.flatMap((g) => g.items), [slashGroups]);

  function acceptAc(name: string) {
    const ta = textareaRef.current;
    if (!ta || !ac) return;
    const pos = ta.selectionStart ?? value.length;
    let next: string;
    let caret: number;
    if (ac.kind === 'var') {
      next = value.slice(0, ac.start) + `{{${name}}}` + value.slice(pos);
      caret = ac.start + name.length + 4;
    } else {
      next = value.slice(0, ac.start) + `@${name}` + value.slice(pos);
      caret = ac.start + name.length + 1;
    }
    onChange(next);
    pendingCaret.current = caret;
    setAc(null);
  }

  /** Replace the "/query" span with `insert` ('' removes it). */
  function applySlash(insert: string, caretAtEnd: boolean) {
    const ta = textareaRef.current;
    if (!ta || !slash) return;
    const pos = ta.selectionStart ?? value.length;
    const next = value.slice(0, slash.start) + insert + value.slice(pos);
    onChange(next);
    pendingCaret.current = caretAtEnd ? slash.start + insert.length : pos;
    setSlash(null);
  }

  function selectSlashItem(item: SlashItem) {
    if (!slash) return;
    switch (item.kind) {
      case 'back':
        setSlash({ ...slash, view: 'root', query: '', index: 0 });
        break;
      case 'param':
        setSlash({ ...slash, view: item.key, query: '', index: 0 });
        break;
      case 'value':
        onSetParam?.(item.key, item.value);
        applySlash('', false);
        break;
      case 'new-variable':
        onNewVariable?.();
        applySlash('', false);
        break;
      case 'var':
        applySlash(`{{${item.name}}}`, true);
        break;
      case 'image':
        applySlash(`@${item.name}`, true);
        break;
      case 'trait':
        applySlash(item.insert, true);
        break;
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    const menuOpen = slash ? slashItems : acMatches;
    const isSlash = Boolean(slash);
    const activeIndex = (slash ?? ac)?.index ?? 0;

    if (!menuOpen || menuOpen.length === 0) {
      if (e.key === 'Escape') {
        setAc(null);
        setSlash(null);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveIndex(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveIndex(-1);
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      const item = menuOpen[activeIndex] as SlashItem | Suggestion | undefined;
      if (!item) return;
      if (isSlash) selectSlashItem(item as SlashItem);
      else acceptAc((item as Suggestion).name);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setAc(null);
      setSlash(null);
    }
  }

  function moveIndex(delta: number) {
    if (slash) {
      setSlash({ ...slash, index: (slash.index + delta + slashItems.length) % slashItems.length });
    } else if (ac) {
      setAc({ ...ac, index: (ac.index + delta + acMatches.length) % acMatches.length });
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

  let slashFlatIndex = -1;

  return (
    <div className="highlight-editor" ref={editorRef}>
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
        onBlur={() => setTimeout(() => { setAc(null); setSlash(null); }, 150)}
        placeholder={placeholder}
        spellCheck={false}
      />

      {slash && slashItems.length > 0 && menuPos && (
        <div className="ac-list slash-menu floating" style={menuPos}>
          {slashGroups.map((group) => (
            <div key={group.title}>
              <div className="ac-group">{group.title}</div>
              {group.items.map((item) => {
                slashFlatIndex += 1;
                const idx = slashFlatIndex;
                let label: string;
                let hint: string | undefined;
                let mono = false;
                if (item.kind === 'var') {
                  label = `{{${item.name}}}`;
                  hint = item.hint;
                  mono = true;
                } else if (item.kind === 'image') {
                  label = `@${item.name}`;
                  hint = item.hint;
                  mono = true;
                } else if (item.kind === 'param') {
                  label = item.label;
                  hint = item.hint;
                } else if (item.kind === 'value') {
                  label = item.label;
                  hint = PARAM_LABELS[item.key];
                } else if (item.kind === 'back') {
                  label = item.label;
                } else if (item.kind === 'trait') {
                  label = item.label;
                } else {
                  label = item.label;
                  hint = item.hint;
                }
                return (
                  <button
                    type="button"
                    key={`${item.kind}-${idx}`}
                    className={`ac-item ${idx === slash.index ? 'active' : ''}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      selectSlashItem(item);
                    }}
                  >
                    <span className={mono ? 'ac-mono' : undefined}>{label}</span>
                    {hint && <span className="ac-hint">{hint}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {ac && acMatches.length > 0 && menuPos && (
        <div className="ac-list floating" style={menuPos}>
          {acMatches.map((s, i) => (
            <button
              type="button"
              key={`${s.kind}-${s.name}`}
              className={`ac-item ${i === ac.index ? 'active' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                acceptAc(s.name);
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
