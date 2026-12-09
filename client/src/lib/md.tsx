import type { ReactNode } from 'react';

/**
 * Tiny markdown renderer for chat bubbles — covers what the prompt designer
 * actually writes: paragraphs, ordered/unordered lists, **bold**, *italic*,
 * `inline code` and ``` fenced blocks. Deliberately not a full markdown
 * implementation (no headings, links, tables) — nothing else is needed and
 * it keeps the bundle dependency-free.
 */

const INLINE_RE = /(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`)/g;

function inlineNodes(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE_RE)) {
    const start = m.index ?? 0;
    if (start > last) out.push(text.slice(last, start));
    const tok = m[0];
    if (tok.startsWith('**')) out.push(<strong key={`${key}-b${start}`}>{tok.slice(2, -2)}</strong>);
    else if (tok.startsWith('`')) out.push(<code key={`${key}-c${start}`}>{tok.slice(1, -1)}</code>);
    else out.push(<em key={`${key}-i${start}`}>{tok.slice(1, -1)}</em>);
    last = start + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function renderMarkdown(text: string): ReactNode[] {
  const blocks: ReactNode[] = [];
  let para: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let fence: string[] | null = null;

  const flushPara = () => {
    if (!para.length) return;
    const key = `p${blocks.length}`;
    blocks.push(<p key={key}>{inlineNodes(para.join('\n'), key)}</p>);
    para = [];
  };
  const flushList = () => {
    if (!list || !list.items.length) {
      list = null;
      return;
    }
    const key = `l${blocks.length}`;
    const items = list.items.map((item, i) => <li key={i}>{inlineNodes(item, `${key}-${i}`)}</li>);
    blocks.push(list.ordered ? <ol key={key}>{items}</ol> : <ul key={key}>{items}</ul>);
    list = null;
  };

  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      if (fence === null) {
        flushPara();
        flushList();
        fence = [];
      } else {
        blocks.push(
          <pre key={`pre${blocks.length}`}>
            <code>{fence.join('\n')}</code>
          </pre>
        );
        fence = null;
      }
      continue;
    }
    if (fence !== null) {
      fence.push(line);
      continue;
    }
    if (!trimmed) {
      flushPara();
      flushList();
      continue;
    }
    const ordered = trimmed.match(/^(\d+)[.)]\s+(.*)$/);
    const unordered = trimmed.match(/^[-*]\s+(.*)$/);
    if (ordered) {
      flushPara();
      if (!list || !list.ordered) {
        flushList();
        list = { ordered: true, items: [] };
      }
      list.items.push(ordered[2]);
    } else if (unordered) {
      flushPara();
      if (!list || list.ordered) {
        flushList();
        list = { ordered: false, items: [] };
      }
      list.items.push(unordered[1]);
    } else {
      flushList();
      para.push(trimmed);
    }
  }
  if (fence !== null) {
    blocks.push(
      <pre key={`pre${blocks.length}`}>
        <code>{fence.join('\n')}</code>
      </pre>
    );
  }
  flushPara();
  flushList();
  return blocks;
}