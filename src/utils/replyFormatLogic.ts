export type InlineSegment =
  | { type: 'text'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'italic'; text: string }
  | { type: 'code'; text: string };

export type ReplyBlock =
  | { type: 'heading'; level: 1 | 2 | 3; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'unordered_list'; items: string[] }
  | { type: 'ordered_list'; items: string[] }
  | { type: 'blockquote'; text: string }
  | { type: 'code'; language: string; code: string; unclosed?: boolean };

/**
 * Parses inline markdown spans (`code`, **bold**, *italic*) safely into typed tokens
 * without HTML injection or breaking on ordinary math expressions like "2 * 3".
 */
export function parseInlineSegments(input: string): InlineSegment[] {
  if (!input) return [];

  const segments: InlineSegment[] = [];
  const tokenRegex = /(`[^`\n]+`|\*\*[^*\n]+?\*\*|\*(?!\s)[^*\n]+?(?<!\s)\*)/g;
  let lastIndex = 0;

  for (const match of input.matchAll(tokenRegex)) {
    const idx = match.index ?? 0;
    const token = match[0];
    if (idx > lastIndex) {
      segments.push({ type: 'text', text: input.slice(lastIndex, idx) });
    }

    if (token.startsWith('`') && token.endsWith('`') && token.length >= 2) {
      segments.push({ type: 'code', text: token.slice(1, -1) });
    } else if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      segments.push({ type: 'bold', text: token.slice(2, -2) });
    } else if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
      segments.push({ type: 'italic', text: token.slice(1, -1) });
    } else {
      segments.push({ type: 'text', text: token });
    }

    lastIndex = idx + token.length;
  }

  if (lastIndex < input.length) {
    segments.push({ type: 'text', text: input.slice(lastIndex) });
  }

  return segments.length > 0 ? segments : [{ type: 'text', text: input }];
}

const HEADING_RE = /^(#{1,3})\s+(.+)$/;
const UNORDERED_RE = /^\s*(?:[-*•])\s+(.+)$/;
const ORDERED_RE = /^\s*\d+[.)]\s+(.+)$/;
const BLOCKQUOTE_RE = /^\s*>\s?(.*)$/;
const FENCE_OPEN_RE = /^\s*```([a-zA-Z0-9_+-]*)\s*$/;
const FENCE_CLOSE_RE = /^\s*```\s*$/;

/**
 * Parses a streaming or completed Markdown reply into structured blocks
 * (headings, paragraphs, bullet lists, numbered steps, quotes, and fenced code blocks).
 */
export function parseReplyBlocks(markdown: string): ReplyBlock[] {
  const normalized = (markdown ?? '').replace(/\r\n?/g, '\n');
  if (!normalized.trim()) return [];

  const lines = normalized.split('\n');
  const blocks: ReplyBlock[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Skip empty spacing lines
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Horizontal rule -> subtle skip (visual divider handled by section spacing)
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      i += 1;
      continue;
    }

    // Fenced code block (supports unclosed fences cleanly during SSE streaming)
    const fenceOpen = line.match(FENCE_OPEN_RE);
    if (fenceOpen) {
      const language = fenceOpen[1]?.trim() || '';
      const codeLines: string[] = [];
      let closed = false;
      i += 1;
      while (i < lines.length) {
        if (FENCE_CLOSE_RE.test(lines[i])) {
          closed = true;
          i += 1;
          break;
        }
        codeLines.push(lines[i]);
        i += 1;
      }
      blocks.push({
        type: 'code',
        language,
        code: codeLines.join('\n'),
        unclosed: !closed,
      });
      continue;
    }

    // Heading (#, ##, ###)
    const heading = line.match(HEADING_RE);
    if (heading) {
      const level = Math.min(3, Math.max(1, heading[1].length)) as 1 | 2 | 3;
      blocks.push({ type: 'heading', level, text: heading[2].trim() });
      i += 1;
      continue;
    }

    // Blockquote (> ...)
    const quote = line.match(BLOCKQUOTE_RE);
    if (quote) {
      const quoteLines: string[] = [quote[1]];
      i += 1;
      while (i < lines.length) {
        const nextQuote = lines[i].match(BLOCKQUOTE_RE);
        if (!nextQuote) break;
        quoteLines.push(nextQuote[1]);
        i += 1;
      }
      blocks.push({ type: 'blockquote', text: quoteLines.join('\n').trim() });
      continue;
    }

    // Unordered list (- , * , • )
    const ul = line.match(UNORDERED_RE);
    if (ul) {
      const items: string[] = [ul[1].trim()];
      i += 1;
      while (i < lines.length) {
        const nextUl = lines[i].match(UNORDERED_RE);
        if (nextUl) {
          items.push(nextUl[1].trim());
          i += 1;
        } else if (
          lines[i].trim() &&
          !HEADING_RE.test(lines[i]) &&
          !ORDERED_RE.test(lines[i]) &&
          !FENCE_OPEN_RE.test(lines[i]) &&
          !BLOCKQUOTE_RE.test(lines[i]) &&
          /^\s{2,}\S/.test(lines[i])
        ) {
          items[items.length - 1] += ` ${lines[i].trim()}`;
          i += 1;
        } else {
          break;
        }
      }
      blocks.push({ type: 'unordered_list', items });
      continue;
    }

    // Ordered list (1. , 2. )
    const ol = line.match(ORDERED_RE);
    if (ol) {
      const items: string[] = [ol[1].trim()];
      i += 1;
      while (i < lines.length) {
        const nextOl = lines[i].match(ORDERED_RE);
        if (nextOl) {
          items.push(nextOl[1].trim());
          i += 1;
        } else if (
          lines[i].trim() &&
          !HEADING_RE.test(lines[i]) &&
          !UNORDERED_RE.test(lines[i]) &&
          !FENCE_OPEN_RE.test(lines[i]) &&
          !BLOCKQUOTE_RE.test(lines[i]) &&
          /^\s{2,}\S/.test(lines[i])
        ) {
          items[items.length - 1] += ` ${lines[i].trim()}`;
          i += 1;
        } else {
          break;
        }
      }
      blocks.push({ type: 'ordered_list', items });
      continue;
    }

    // Prose paragraph (stops before blank line or another block structure)
    const paraLines: string[] = [line.trim()];
    i += 1;
    while (i < lines.length) {
      const next = lines[i];
      if (
        !next.trim() ||
        FENCE_OPEN_RE.test(next) ||
        HEADING_RE.test(next) ||
        UNORDERED_RE.test(next) ||
        ORDERED_RE.test(next) ||
        BLOCKQUOTE_RE.test(next)
      ) {
        break;
      }
      paraLines.push(next.trim());
      i += 1;
    }
    blocks.push({ type: 'paragraph', text: paraLines.join('\n') });
  }

  return blocks;
}
