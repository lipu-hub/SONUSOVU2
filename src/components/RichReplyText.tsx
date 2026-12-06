import React, { useState } from 'react';
import { Check, Copy, Play } from 'lucide-react';
import {
  parseInlineSegments,
  parseReplyBlocks,
  type InlineSegment,
  type ReplyBlock,
} from '../utils/replyFormatLogic';

interface RichReplyTextProps {
  text: string;
  onRunInCodeLab?: (language: 'html' | 'css' | 'js' | 'python', code: string) => void;
}

const renderInline = (segments: InlineSegment[], keyPrefix: string) =>
  segments.map((seg, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (seg.type === 'bold') {
      return (
        <strong key={key} className="font-semibold text-[var(--sovu-text)]">
          {seg.text}
        </strong>
      );
    }
    if (seg.type === 'italic') {
      return (
        <em key={key} className="italic text-[var(--sovu-text-soft)]">
          {seg.text}
        </em>
      );
    }
    if (seg.type === 'code') {
      return (
        <code
          key={key}
          className="rounded-md border border-[var(--sovu-border)] bg-[var(--sovu-surface-2)] px-1.5 py-0.5 font-mono text-[13px] text-[var(--sovu-accent-text)]"
        >
          {seg.text}
        </code>
      );
    }
    return <React.Fragment key={key}>{seg.text}</React.Fragment>;
  });

function normalizePlaygroundLang(lang: string): 'html' | 'css' | 'js' | 'python' | null {
  const clean = lang.trim().toLowerCase();
  if (clean === 'html' || clean === 'htm') return 'html';
  if (clean === 'css') return 'css';
  if (clean === 'js' || clean === 'javascript') return 'js';
  if (clean === 'python' || clean === 'py') return 'python';
  return null;
}

const CodeBlockCard: React.FC<{
  language: string;
  code: string;
  onRunInCodeLab?: (language: 'html' | 'css' | 'js' | 'python', code: string) => void;
}> = ({ language, code, onRunInCodeLab }) => {
  const [copied, setCopied] = useState(false);
  const playgroundLang = normalizePlaygroundLang(language);

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  return (
    <div className="my-2.5 overflow-hidden rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-code-bg)]">
      <div className="flex items-center justify-between border-b border-[var(--sovu-border)] bg-[var(--sovu-code-head)] px-3.5 py-2 text-[11px] text-[var(--sovu-muted)]">
        <span className="font-mono uppercase tracking-wider text-[var(--sovu-text-soft)]">
          {language || 'code'}
        </span>
        <div className="flex items-center gap-1.5">
          {onRunInCodeLab && playgroundLang && (
            <button
              type="button"
              onClick={() => onRunInCodeLab(playgroundLang, code)}
              aria-label="Run in Code Lab"
              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-[var(--sovu-accent-text)] transition-colors hover:bg-[var(--sovu-surface-3)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="h-3 w-3" aria-hidden="true" />
              <span>Try in Code Lab</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleCopyCode()}
            aria-label="Copy code snippet"
            className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-[var(--sovu-text-soft)] transition-colors hover:bg-[var(--sovu-surface-3)] hover:text-[var(--sovu-accent-text)] whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-300" aria-hidden="true" />
                <span className="text-emerald-600 dark:text-emerald-300">Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" aria-hidden="true" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
      </div>
      <pre className="overflow-x-auto px-4 py-3 font-mono text-[13px] leading-relaxed text-[var(--sovu-text)]">
        <code>{code}</code>
      </pre>
    </div>
  );
};

function stripIncompleteManhwaTags(raw: string): string {
  return raw
    .replace(/<manhwa_command>[\s\S]*?<\/manhwa_command>/gi, '')
    .replace(/<manhwa_command>[\s\S]*$/i, '')
    .trim();
}

export const RichReplyText: React.FC<RichReplyTextProps> = ({ text, onRunInCodeLab }) => {
  const visibleText = stripIncompleteManhwaTags(text);
  const blocks: ReplyBlock[] = parseReplyBlocks(visibleText);

  if (blocks.length === 0) {
    return (
      <p className="whitespace-pre-wrap text-[15.5px] leading-relaxed text-[var(--sovu-text)]">
        {visibleText}
      </p>
    );
  }

  return (
    <div className="space-y-3 text-[15.5px] leading-relaxed text-[var(--sovu-text)]">
      {blocks.map((block, index) => {
        const key = `block-${index}`;

        if (block.type === 'heading') {
          const sizeClass =
            block.level === 1
              ? 'text-lg font-semibold text-[var(--sovu-text)]'
              : block.level === 2
                ? 'text-base font-semibold text-[var(--sovu-text)]'
                : 'text-[15px] font-semibold text-[var(--sovu-accent-text)]';
          return (
            <h3 key={key} className={`pt-1 font-display tracking-tight ${sizeClass}`}>
              {renderInline(parseInlineSegments(block.text), key)}
            </h3>
          );
        }

        if (block.type === 'unordered_list') {
          return (
            <ul key={key} className="space-y-1.5 pl-1">
              {block.items.map((item, itemIdx) => (
                <li key={`${key}-li-${itemIdx}`} className="flex items-start gap-2.5">
                  <span
                    aria-hidden="true"
                    className="mt-[10px] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--sovu-accent)]"
                  />
                  <span className="min-w-0 flex-1">
                    {renderInline(parseInlineSegments(item), `${key}-${itemIdx}`)}
                  </span>
                </li>
              ))}
            </ul>
          );
        }

        if (block.type === 'ordered_list') {
          return (
            <ol key={key} className="space-y-1.5 pl-1">
              {block.items.map((item, itemIdx) => (
                <li key={`${key}-ol-${itemIdx}`} className="flex items-start gap-2.5">
                  <span className="mt-0.5 min-w-[20px] shrink-0 font-mono text-xs font-semibold text-[var(--sovu-accent-text)] tabular-nums">
                    {itemIdx + 1}.
                  </span>
                  <span className="min-w-0 flex-1">
                    {renderInline(parseInlineSegments(item), `${key}-${itemIdx}`)}
                  </span>
                </li>
              ))}
            </ol>
          );
        }

        if (block.type === 'blockquote') {
          return (
            <blockquote
              key={key}
              className="rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] px-3.5 py-2.5 text-[14.5px] text-[var(--sovu-text-soft)]"
            >
              <span className="whitespace-pre-line">
                {renderInline(parseInlineSegments(block.text), key)}
              </span>
            </blockquote>
          );
        }

        if (block.type === 'code') {
          return (
            <CodeBlockCard
              key={key}
              language={block.language}
              code={block.code}
              onRunInCodeLab={onRunInCodeLab}
            />
          );
        }

        return (
          <p key={key} className="whitespace-pre-line text-[15.5px] leading-relaxed">
            {renderInline(parseInlineSegments(block.text), key)}
          </p>
        );
      })}
    </div>
  );
};
