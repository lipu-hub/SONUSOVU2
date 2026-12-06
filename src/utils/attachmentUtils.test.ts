import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAttachmentSummaryText,
  buildGeminiMessageParts,
  classifyAttachmentKind,
  classifyScreenShareError,
  formatFileSize,
  sanitizeIncomingAttachments,
  toPersistedAttachments,
  validateAttachmentCandidate,
} from './attachmentUtils';

test('classifyAttachmentKind identifies images, pdfs, audio, code/text files, and unsupported binaries', () => {
  assert.equal(classifyAttachmentKind('image/png', 'screenshot.png'), 'image');
  assert.equal(classifyAttachmentKind('', 'notes.jpg'), 'image');
  assert.equal(classifyAttachmentKind('application/pdf', 'chapter1.pdf'), 'pdf');
  assert.equal(classifyAttachmentKind('audio/mpeg', 'voice.mp3'), 'audio');
  assert.equal(classifyAttachmentKind('', 'App.tsx'), 'text');
  assert.equal(classifyAttachmentKind('text/markdown', 'README.md'), 'text');
  assert.equal(classifyAttachmentKind('application/octet-stream', 'archive.exe'), 'unsupported');
});

test('formatFileSize formats bytes, kilobytes, and megabytes cleanly', () => {
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(2048), '2 KB');
  assert.equal(formatFileSize(1.5 * 1024 * 1024), '1.5 MB');
});

test('validateAttachmentCandidate enforces count, 15MB limit, and supported file types', () => {
  const ok = validateAttachmentCandidate('notes.pdf', 'application/pdf', 500_000, 0);
  assert.equal(ok.ok, true);

  const tooMany = validateAttachmentCandidate('a.png', 'image/png', 1000, 4);
  assert.equal(tooMany.ok, false);

  const tooLarge = validateAttachmentCandidate('video.pdf', 'application/pdf', 20 * 1024 * 1024, 0);
  assert.equal(tooLarge.ok, false);

  const badType = validateAttachmentCandidate('program.exe', 'application/x-msdownload', 1000, 0);
  assert.equal(badType.ok, false);
});

test('sanitizeIncomingAttachments filters invalid entries and strips oversized payloads safely', () => {
  const sanitized = sanitizeIncomingAttachments([
    {
      id: 'att-1',
      name: 'error.png',
      mimeType: 'image/png',
      sizeBytes: 12000,
      kind: 'image',
      source: 'screenshare',
      dataBase64: 'YWJjZA==',
      previewDataUrl: 'data:image/jpeg;base64,YWJj',
    },
    {
      id: 'att-2',
      name: 'notes.md',
      mimeType: 'text/markdown',
      sizeBytes: 400,
      kind: 'text',
      source: 'upload',
      textContent: '# Physics Notes\nThermodynamics first law',
    },
    {
      id: 'bad-empty-image',
      name: 'empty.png',
      mimeType: 'image/png',
      sizeBytes: 100,
      kind: 'image',
      source: 'upload',
    },
  ]);

  assert.equal(sanitized.length, 2);
  assert.equal(sanitized[0].source, 'screenshare');
  assert.equal(sanitized[1].kind, 'text');
  assert.ok(sanitized[1].textExcerpt?.includes('Physics Notes'));

  const persisted = toPersistedAttachments(sanitized);
  assert.equal('dataBase64' in persisted[0], false);
  assert.equal('textContent' in persisted[1], false);
  assert.equal(persisted[0].previewDataUrl, 'data:image/jpeg;base64,YWJj');
});

test('buildGeminiMessageParts produces multimodal parts for images, text files, and default screen prompt', () => {
  const parts = buildGeminiMessageParts('', [
    {
      id: 'scr-1',
      name: 'Screen capture.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 24000,
      kind: 'image',
      source: 'screenshare',
      dataBase64: 'ZmFrZV9qcGc=',
    },
    {
      id: 'txt-1',
      name: 'main.ts',
      mimeType: 'text/plain',
      sizeBytes: 100,
      kind: 'text',
      source: 'upload',
      textContent: 'console.log("hello");',
    },
  ]);

  assert.equal(parts.length, 4);
  assert.ok('text' in parts[0] && parts[0].text.includes('Live screen share frame'));
  assert.ok('inlineData' in parts[1] && parts[1].inlineData.mimeType === 'image/jpeg');
  assert.ok('text' in parts[2] && parts[2].text.includes('console.log'));
  assert.ok('text' in parts[3] && parts[3].text.includes('shared screen'));

  const summary = buildAttachmentSummaryText([
    {
      id: 'scr-1',
      name: 'Screen capture.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 24000,
      kind: 'image',
      source: 'screenshare',
    },
  ]);
  assert.equal(summary, 'Screen share frame (Screen capture.jpg)');
});

test('classifyScreenShareError distinguishes permissions-policy block, cancellation, and unsupported browsers', () => {
  const policyErr = new DOMException(
    'Failed to execute \'getDisplayMedia\' on \'MediaDevices\': Access to the feature "display-capture" is disallowed by permissions policy.',
    'NotAllowedError'
  );
  const policyInfo = classifyScreenShareError(policyErr);
  assert.equal(policyInfo.reason, 'policy-blocked');
  assert.equal(policyInfo.showOpenNewTab, true);
  assert.equal(policyInfo.showUploadAction, true);

  const cancelErr = new DOMException('Permission denied by user', 'NotAllowedError');
  const cancelInfo = classifyScreenShareError(cancelErr);
  assert.equal(cancelInfo.reason, 'cancelled');
  assert.equal(cancelInfo.showOpenNewTab, false);
  assert.equal(cancelInfo.showUploadAction, true);

  const unsupportedErr = new DOMException('Not supported', 'NotSupportedError');
  const unsupportedInfo = classifyScreenShareError(unsupportedErr);
  assert.equal(unsupportedInfo.reason, 'unsupported');
  assert.equal(unsupportedInfo.showUploadAction, true);
});

test('classifyAttachmentKind and extractOfficeDocumentText parse .pptx drafts and .docx lab records cleanly', async () => {
  const JSZip = (await import('jszip')).default;
  const { extractDocxParagraphsFromXml, extractOfficeDocumentText } = await import(
    './attachmentUtils'
  );

  assert.equal(
    classifyAttachmentKind(
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'dom2-slides.pptx'
    ),
    'text'
  );
  assert.equal(
    classifyAttachmentKind(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'lab-record.docx'
    ),
    'text'
  );

  const pptxZip = new JSZip();
  pptxZip.file(
    'ppt/slides/slide1.xml',
    '<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>DOM-2 Events &amp; Range</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>'
  );
  pptxZip.file(
    'ppt/notesSlides/notesSlide1.xml',
    '<p:notes><a:p><a:r><a:t>Explain capturing phase first.</a:t></a:r></a:p></p:notes>'
  );
  const pptxBytes = await pptxZip.generateAsync({ type: 'uint8array' });
  const pptxText = await extractOfficeDocumentText(pptxBytes, 'dom2-draft.pptx');
  assert.ok(pptxText.includes('Slide 1'));
  assert.ok(pptxText.includes('DOM-2 Events & Range'));
  assert.ok(pptxText.includes('Explain capturing phase first.'));

  const docxXml =
    '<w:document><w:body><w:p><w:r><w:t>Aim: Verify DOM-2 Traversal</w:t></w:r></w:p><w:p><w:r><w:t>Status: Ready</w:t></w:r></w:p></w:body></w:document>';
  assert.deepEqual(extractDocxParagraphsFromXml(docxXml), [
    'Aim: Verify DOM-2 Traversal',
    'Status: Ready',
  ]);
  const docxZip = new JSZip();
  docxZip.file('word/document.xml', docxXml);
  const docxBytes = await docxZip.generateAsync({ type: 'uint8array' });
  const docxText = await extractOfficeDocumentText(docxBytes, 'lab-record.docx');
  assert.ok(docxText.includes('Aim: Verify DOM-2 Traversal'));
});

