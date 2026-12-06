import test from 'node:test';
import assert from 'node:assert/strict';
import { decodePcm16LeChunk } from './audioPlayer';

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

test('decodePcm16LeChunk carries odd trailing bytes across consecutive PCM chunks cleanly', () => {
  // Sample 1: 0x0100 -> 256, Sample 2: 0xFEFF -> -257 (signed Int16 LE: 0xFF, 0xFE => -257)
  const chunk1 = new Uint8Array([0x00, 0x01, 0xff]); // 1 full sample + 1 dangling low byte
  const chunk2 = new Uint8Array([0xfe, 0x00, 0x40]); // high byte of sample 2 + sample 3 (0x4000 = 16384)

  const res1 = decodePcm16LeChunk(toBase64(chunk1), null);
  assert.equal(res1.float32.length, 1);
  assert.ok(Math.abs(res1.float32[0] - 256 / 32768) < 1e-6);
  assert.equal(res1.pendingByte, 0xff);

  const res2 = decodePcm16LeChunk(toBase64(chunk2), res1.pendingByte);
  assert.equal(res2.float32.length, 2);
  assert.ok(Math.abs(res2.float32[0] - -257 / 32768) < 1e-6);
  assert.ok(Math.abs(res2.float32[1] - 16384 / 32768) < 1e-6);
  assert.equal(res2.pendingByte, null);
});

test('decodePcm16LeChunk handles single-byte chunks without dropping data', () => {
  const res1 = decodePcm16LeChunk(toBase64(new Uint8Array([0x00])), null);
  assert.equal(res1.float32.length, 0);
  assert.equal(res1.pendingByte, 0x00);

  const res2 = decodePcm16LeChunk(toBase64(new Uint8Array([0x20])), res1.pendingByte);
  assert.equal(res2.float32.length, 1);
  assert.ok(Math.abs(res2.float32[0] - 8192 / 32768) < 1e-6);
  assert.equal(res2.pendingByte, null);
});
