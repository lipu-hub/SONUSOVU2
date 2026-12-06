import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSandboxDocument, CODE_LESSONS } from './webCompiler';

test('buildSandboxDocument creates isolated HTML document and escapes closing script/style tags', () => {
  const doc = buildSandboxDocument(
    '<h1>Hello</h1>',
    'body { color: red; } </style><script>evil()</script>',
    'console.log("</script>");',
    'run-42'
  );

  assert.ok(doc.includes('<!doctype html>'));
  assert.ok(doc.includes('<h1>Hello</h1>'));
  assert.ok(doc.includes('var RUN_ID = "run-42";'));
  assert.ok(doc.includes('<\\/style>'));
  assert.ok(doc.includes('<\\/script>'));
  // Ensure only the outer wrapper closing tags remain unescaped
  assert.equal((doc.match(/<\/style>/gi) ?? []).length, 1);
  assert.equal((doc.match(/<\/script>/gi) ?? []).length, 1);
});

test('CODE_LESSONS cover HTML, CSS, JavaScript, and practice task checks validate correctly', () => {
  const tracks = new Set(CODE_LESSONS.map((l) => l.track));
  assert.ok(tracks.has('html'));
  assert.ok(tracks.has('css'));
  assert.ok(tracks.has('js'));
  assert.ok(tracks.has('project'));

  const htmlBasics = CODE_LESSONS.find((l) => l.id === 'html-basics')!;
  assert.equal(
    htmlBasics.checkTask({
      html: htmlBasics.starterHtml,
      css: htmlBasics.starterCss,
      js: htmlBasics.starterJs,
    }).passed,
    false
  );
  assert.equal(
    htmlBasics.checkTask({
      html: '<ul><li>HTML</li><li>CSS</li></ul>',
      css: '',
      js: '',
    }).passed,
    true
  );

  const cssFlex = CODE_LESSONS.find((l) => l.id === 'css-flexbox')!;
  assert.equal(
    cssFlex.checkTask({
      html: cssFlex.starterHtml,
      css: '.row { display: flex; gap: 16px; }',
      js: '',
    }).passed,
    true
  );

  const jsCounter = CODE_LESSONS.find((l) => l.id === 'js-click-counter')!;
  assert.equal(
    jsCounter.checkTask({
      html: jsCounter.starterHtml,
      css: jsCounter.starterCss,
      js: jsCounter.starterJs,
    }).passed,
    false
  );
  assert.equal(
    jsCounter.checkTask({
      html: jsCounter.starterHtml,
      css: jsCounter.starterCss,
      js: 'btn.addEventListener("click", () => { count++; valueEl.textContent = count; });',
    }).passed,
    true
  );
});
