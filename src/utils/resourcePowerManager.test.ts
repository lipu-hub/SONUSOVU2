import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computePowerProfilePolicy,
  sanitizePowerProfileMode,
} from '../../server/resourceManager.ts';
import {
  classifyModularFileType,
} from '../../server/largeFileEngine.ts';
import {
  isModularStreamableFile,
  sanitizeIncomingAttachments,
} from './attachmentUtils.ts';

test('computePowerProfilePolicy scales threads, burst sizes, and RAM guard thresholds cleanly by profile', () => {
  const eco = computePowerProfilePolicy('eco', 4);
  const balanced = computePowerProfilePolicy('balanced', 4);
  const turbo = computePowerProfilePolicy('turbo', 4);

  assert.equal(eco.ffmpegThreads, 1);
  assert.ok(eco.cooldownMs > balanced.cooldownMs);
  assert.ok(eco.pdfPagesPerBurst < balanced.pdfPagesPerBurst);
  assert.ok(eco.maxRamPercentGuard < balanced.maxRamPercentGuard);
  assert.ok(balanced.maxRamPercentGuard < turbo.maxRamPercentGuard);
  assert.equal(turbo.ffmpegThreads, 4);
  assert.equal(sanitizePowerProfileMode('unknown'), 'balanced');
});

test('classifyModularFileType and isModularStreamableFile route large PDFs, archives, and huge text files to modular streaming', () => {
  assert.equal(classifyModularFileType('solo-leveling-ch45.pdf', 'application/pdf'), 'pdf');
  assert.equal(classifyModularFileType('manhwa-pack.cbz', 'application/octet-stream'), 'archive');
  assert.equal(classifyModularFileType('notes-dump.csv', 'text/csv'), 'text');
  assert.equal(classifyModularFileType('chapter.mp4', 'video/mp4'), 'video');

  assert.equal(isModularStreamableFile('huge.pdf', 'application/pdf', 45 * 1024 * 1024), true);
  assert.equal(isModularStreamableFile('chapter.cbz', 'application/octet-stream', 2 * 1024 * 1024), true);
  assert.equal(isModularStreamableFile('small.png', 'image/png', 150 * 1024), false);
  assert.equal(isModularStreamableFile('virus.exe', 'application/octet-stream', 50 * 1024 * 1024), false);
});

test('sanitizeIncomingAttachments preserves modularJobId metadata without requiring huge base64 strings', () => {
  const cleaned = sanitizeIncomingAttachments([
    {
      id: 'modatt-job123456',
      name: 'huge-textbook.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 98_500_000,
      kind: 'pdf',
      source: 'upload',
      modularJobId: 'job-abc12345',
      moduleCount: 14,
      totalPages: 70,
      textExcerpt: '14 module(s) · 70 pages · 93.9 MB',
    },
  ]);

  assert.equal(cleaned.length, 1);
  assert.equal(cleaned[0].modularJobId, 'job-abc12345');
  assert.equal(cleaned[0].moduleCount, 14);
  assert.equal(cleaned[0].totalPages, 70);
});
