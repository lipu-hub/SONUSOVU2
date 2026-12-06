import test from 'node:test';
import assert from 'node:assert/strict';
import { parseInlineSegments, parseReplyBlocks } from './replyFormatLogic';

test('parseInlineSegments parses bold, italic, and inline code cleanly without mangling math', () => {
  const segments = parseInlineSegments('Use **bold**, *calm focus*, and `npm run build` for 2 * 3.');
  assert.deepEqual(segments, [
    { type: 'text', text: 'Use ' },
    { type: 'bold', text: 'bold' },
    { type: 'text', text: ', ' },
    { type: 'italic', text: 'calm focus' },
    { type: 'text', text: ', and ' },
    { type: 'code', text: 'npm run build' },
    { type: 'text', text: ' for 2 * 3.' },
  ]);
});

test('parseReplyBlocks splits headings, lists, blockquotes, paragraphs, and fenced code blocks', () => {
  const md = [
    '### Quick Breakdown',
    '',
    'Here is a **clear** summary:',
    '- First point with `inline` code',
    '- Second point',
    '',
    '1. Step one',
    '2. Step two',
    '',
    '> Take a steady breath first.',
    '',
    '```ts',
    'const ok = true;',
    '```',
  ].join('\n');

  const blocks = parseReplyBlocks(md);
  assert.equal(blocks.length, 6);
  assert.deepEqual(blocks[0], { type: 'heading', level: 3, text: 'Quick Breakdown' });
  assert.deepEqual(blocks[1], { type: 'paragraph', text: 'Here is a **clear** summary:' });
  assert.deepEqual(blocks[2], {
    type: 'unordered_list',
    items: ['First point with `inline` code', 'Second point'],
  });
  assert.deepEqual(blocks[3], {
    type: 'ordered_list',
    items: ['Step one', 'Step two'],
  });
  assert.deepEqual(blocks[4], { type: 'blockquote', text: 'Take a steady breath first.' });
  assert.deepEqual(blocks[5], {
    type: 'code',
    language: 'ts',
    code: 'const ok = true;',
    unclosed: false,
  });
});

test('parseReplyBlocks handles unclosed fenced code blocks cleanly during streaming', () => {
  const partial = 'Try this:\n\n```python\nprint("hello")';
  const blocks = parseReplyBlocks(partial);
  assert.equal(blocks.length, 2);
  assert.deepEqual(blocks[0], { type: 'paragraph', text: 'Try this:' });
  assert.deepEqual(blocks[1], {
    type: 'code',
    language: 'python',
    code: 'print("hello")',
    unclosed: true,
  });
});
