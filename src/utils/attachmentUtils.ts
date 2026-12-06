import JSZip from 'jszip';
import type {
  AttachmentKind,
  AttachmentSource,
  IncomingAttachment,
  MessageAttachment,
} from '../types/companion';
function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

function parsePptxXmlTexts(xmlText: string): string[] {
  const lines: string[] = [];
  const pMatches = xmlText.match(/<a:p\b[\s\S]*?<\/a:p>/g) ?? [];
  for (const pXml of pMatches) {
    const tMatches = Array.from(pXml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g));
    const joined = tMatches.map((m) => decodeXmlEntities(m[1])).join('').trim();
    if (joined) {
      lines.push(joined);
    }
  }
  return lines;
}

export const MAX_ATTACHMENTS_PER_MESSAGE = 4;
export const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024; // 15 MB
export const MAX_TEXT_ATTACHMENT_CHARS = 30_000;

const TEXT_EXTENSIONS = new Set([
  'txt',
  'md',
  'markdown',
  'csv',
  'json',
  'js',
  'mjs',
  'cjs',
  'ts',
  'tsx',
  'jsx',
  'py',
  'java',
  'c',
  'cpp',
  'cc',
  'h',
  'hpp',
  'cs',
  'go',
  'rs',
  'rb',
  'php',
  'html',
  'htm',
  'css',
  'scss',
  'sql',
  'xml',
  'yaml',
  'yml',
  'toml',
  'ini',
  'env',
  'log',
  'sh',
  'bash',
  'tex',
  'rtf',
]);

const OFFICE_TEXT_EXTENSIONS = new Set(['pptx', 'docx']);
const OFFICE_MIME_PREFIXES = [
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
];

const TEXT_MIME_PREFIXES = ['text/', 'application/json', 'application/xml', 'application/javascript', 'application/typescript'];

export function getFileExtension(filename: string): string {
  const clean = filename.trim().toLowerCase();
  const idx = clean.lastIndexOf('.');
  if (idx === -1 || idx === clean.length - 1) return '';
  return clean.slice(idx + 1);
}

export function classifyAttachmentKind(
  mimeType: string,
  filename: string
): AttachmentKind | 'unsupported' {
  const mime = mimeType.trim().toLowerCase();
  const ext = getFileExtension(filename);

  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) {
    return 'image';
  }
  if (mime === 'application/pdf' || ext === 'pdf') {
    return 'pdf';
  }
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a', 'webm'].includes(ext)) {
    return 'audio';
  }
  if (
    TEXT_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix)) ||
    TEXT_EXTENSIONS.has(ext) ||
    OFFICE_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix)) ||
    OFFICE_TEXT_EXTENSIONS.has(ext)
  ) {
    return 'text';
  }
  return 'unsupported';
}

export function isModularStreamableFile(
  filename: string,
  mimeType: string,
  sizeBytes: number
): boolean {
  const ext = getFileExtension(filename);
  const mime = mimeType.trim().toLowerCase();
  if (['exe', 'dll', 'bat', 'cmd', 'msi', 'com', 'scr'].includes(ext)) {
    return false;
  }
  if (ext === 'cbz' || ext === 'zip' || mime === 'application/zip' || mime === 'application/x-cbz') {
    return true;
  }
  if (mime.startsWith('video/') || ['mp4', 'mov', 'mkv', 'webm', 'avi'].includes(ext)) {
    return true;
  }
  // Route PDFs > 4MB or any supported file > 6MB or huge text/office files > 250KB through server modular streaming
  if ((mime === 'application/pdf' || ext === 'pdf') && sizeBytes > 4 * 1024 * 1024) {
    return true;
  }
  if (sizeBytes > 6 * 1024 * 1024) {
    return true;
  }
  if ((ext === 'txt' || ext === 'csv' || ext === 'json' || ext === 'log' || ext === 'docx' || ext === 'pptx') && sizeBytes > 250 * 1024) {
    return true;
  }
  return false;
}

export function extractDocxParagraphsFromXml(docXml: string): string[] {
  const paragraphs: string[] = [];
  const pMatches = docXml.match(/<w:p\b[\s\S]*?<\/w:p>/g) ?? [];
  for (const pXml of pMatches) {
    const tMatches = Array.from(pXml.matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g));
    const joined = tMatches.map((m) => decodeXmlEntities(m[1])).join('').trim();
    if (joined) {
      paragraphs.push(joined);
    }
  }
  return paragraphs;
}

export async function extractOfficeDocumentText(
  bytes: ArrayBuffer | Uint8Array,
  filename: string
): Promise<string> {
  const ext = getFileExtension(filename);
  const zip = await JSZip.loadAsync(bytes);

  if (ext === 'pptx') {
    const slidePaths = Object.keys(zip.files)
      .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
      .sort((a, b) => {
        const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
        const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
        return na - nb;
      });

    if (slidePaths.length === 0) {
      throw new Error(`No slide XML content found inside "${filename}".`);
    }

    const blocks: string[] = [`[PowerPoint Draft: ${filename} — ${slidePaths.length} slides]`];
    for (let i = 0; i < slidePaths.length; i += 1) {
      const slideXml = await zip.files[slidePaths[i]].async('string');
      const lines = parsePptxXmlTexts(slideXml);
      const slideNum = slidePaths[i].match(/slide(\d+)\.xml/i)?.[1] ?? String(i + 1);
      const noteFile = zip.files[`ppt/notesSlides/notesSlide${slideNum}.xml`];
      const noteLines = noteFile ? parsePptxXmlTexts(await noteFile.async('string')) : [];

      blocks.push(
        `\n--- Slide ${i + 1} ---\n${lines.length > 0 ? lines.join('\n') : '(Empty slide)'}${
          noteLines.length > 0 ? `\n[Speaker Notes]: ${noteLines.join(' ')}` : ''
        }`
      );
    }
    return blocks.join('\n').slice(0, MAX_TEXT_ATTACHMENT_CHARS);
  }

  if (ext === 'docx') {
    const docFile = zip.files['word/document.xml'];
    if (!docFile) {
      throw new Error(`No Word document body found inside "${filename}".`);
    }
    const docXml = await docFile.async('string');
    const paragraphs = extractDocxParagraphsFromXml(docXml);
    if (paragraphs.length === 0) {
      throw new Error(`"${filename}" appears to have no readable text paragraphs.`);
    }
    return `[Word Document: ${filename}]\n${paragraphs.join('\n\n')}`.slice(
      0,
      MAX_TEXT_ATTACHMENT_CHARS
    );
  }

  return '';
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function validateAttachmentCandidate(
  name: string,
  mimeType: string,
  sizeBytes: number,
  currentCount: number
): { ok: true; kind: AttachmentKind } | { ok: false; error: string } {
  if (currentCount >= MAX_ATTACHMENTS_PER_MESSAGE) {
    return {
      ok: false,
      error: `Aap ek message mein maximum ${MAX_ATTACHMENTS_PER_MESSAGE} files attach kar sakte hain.`,
    };
  }
  if (sizeBytes > MAX_ATTACHMENT_BYTES) {
    return {
      ok: false,
      error: `"${name}" 15 MB se badi hai. Kripya 15 MB se chhoti file upload karein.`,
    };
  }
  const kind = classifyAttachmentKind(mimeType, name);
  if (kind === 'unsupported') {
    return {
      ok: false,
      error: `"${name}" supported format mein nahi hai. Images, PDF, audio, ya text/code files upload karein.`,
    };
  }
  return { ok: true, kind };
}

export function sanitizeIncomingAttachments(rawList: unknown): IncomingAttachment[] {
  if (!Array.isArray(rawList)) return [];
  const results: IncomingAttachment[] = [];

  for (let i = 0; i < Math.min(rawList.length, MAX_ATTACHMENTS_PER_MESSAGE); i += 1) {
    const item = rawList[i] as Partial<IncomingAttachment> | null | undefined;
    if (!item || typeof item !== 'object') continue;

    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim().slice(0, 140) : `attachment-${i + 1}`;
    const mimeType = typeof item.mimeType === 'string' && item.mimeType.trim() ? item.mimeType.trim().slice(0, 120) : 'application/octet-stream';
    const sizeBytes = typeof item.sizeBytes === 'number' && Number.isFinite(item.sizeBytes) ? Math.max(0, Math.round(item.sizeBytes)) : 0;
    const classified = classifyAttachmentKind(mimeType, name);
    if (classified === 'unsupported') continue;

    const source: AttachmentSource = item.source === 'screenshare' ? 'screenshare' : 'upload';
    const dataBase64 =
      typeof item.dataBase64 === 'string' && item.dataBase64.length > 0 && item.dataBase64.length <= 22_000_000
        ? item.dataBase64
        : undefined;
    const textContent =
      typeof item.textContent === 'string' && item.textContent.length > 0
        ? item.textContent.slice(0, MAX_TEXT_ATTACHMENT_CHARS)
        : undefined;
    const previewDataUrl =
      typeof item.previewDataUrl === 'string' &&
      item.previewDataUrl.startsWith('data:image/') &&
      item.previewDataUrl.length <= 350_000
        ? item.previewDataUrl
        : undefined;
    const textExcerpt =
      typeof item.textExcerpt === 'string' && item.textExcerpt.trim()
        ? item.textExcerpt.trim().slice(0, 220)
        : textContent
          ? textContent.trim().slice(0, 220)
          : undefined;

    const modularJobId =
      typeof item.modularJobId === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(item.modularJobId.trim())
        ? item.modularJobId.trim()
        : undefined;
    const moduleCount =
      typeof item.moduleCount === 'number' && Number.isFinite(item.moduleCount)
        ? Math.max(1, Math.round(item.moduleCount))
        : undefined;
    const totalPages =
      typeof item.totalPages === 'number' && Number.isFinite(item.totalPages)
        ? Math.max(1, Math.round(item.totalPages))
        : undefined;

    if (!modularJobId) {
      if (classified === 'text' && !textContent && !dataBase64) continue;
      if (classified !== 'text' && !dataBase64) continue;
    }

    results.push({
      id: typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 80) : `att-${Date.now()}-${i}`,
      name,
      mimeType: classified === 'pdf' ? 'application/pdf' : mimeType,
      sizeBytes,
      kind: classified,
      source,
      dataBase64,
      textContent,
      previewDataUrl,
      textExcerpt,
      modularJobId,
      moduleCount,
      totalPages,
    });
  }

  return results;
}

export function toPersistedAttachments(attachments: IncomingAttachment[]): MessageAttachment[] {
  return attachments.map((att) => ({
    id: att.id,
    name: att.name,
    mimeType: att.mimeType,
    sizeBytes: att.sizeBytes,
    kind: att.kind,
    source: att.source,
    previewDataUrl: att.previewDataUrl,
    textExcerpt: att.textExcerpt,
    ...(att.modularJobId ? { modularJobId: att.modularJobId } : {}),
    ...(att.moduleCount ? { moduleCount: att.moduleCount } : {}),
    ...(att.totalPages ? { totalPages: att.totalPages } : {}),
  }));
}

export function buildAttachmentSummaryText(attachments: MessageAttachment[]): string {
  if (attachments.length === 0) return '';
  return attachments
    .map((att) => `${att.source === 'screenshare' ? 'Screen share frame' : att.kind} (${att.name})`)
    .join(', ');
}

export type GeminiContentPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } };

export function buildGeminiMessageParts(
  userText: string,
  attachments: IncomingAttachment[]
): GeminiContentPart[] {
  const parts: GeminiContentPart[] = [];

  for (const att of attachments) {
    if (att.kind === 'text' && att.textContent) {
      parts.push({
        text: `[Attached file: ${att.name}]\n${att.textContent}`,
      });
    } else if (att.dataBase64) {
      const label =
        att.source === 'screenshare'
          ? `[Live screen share frame: ${att.name}]`
          : `[Attached ${att.kind}: ${att.name}]`;
      parts.push({ text: label });
      parts.push({
        inlineData: {
          mimeType: att.mimeType,
          data: att.dataBase64,
        },
      });
    }
  }

  const trimmed = userText.trim();
  if (trimmed) {
    parts.push({ text: trimmed });
  } else if (attachments.length > 0) {
    const hasScreen = attachments.some((a) => a.source === 'screenshare');
    parts.push({
      text: hasScreen
        ? 'Please look at my shared screen and help me understand or work through what is shown.'
        : 'Please review what I uploaded and respond warmly and helpfully.',
    });
  }

  return parts;
}

// --- Browser-side File & Screen Frame Helpers ---

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image.'));
    img.src = src;
  });
}

function renderCanvasScaledDataUrl(
  source: CanvasImageSource,
  naturalWidth: number,
  naturalHeight: number,
  maxDimension: number,
  quality: number
): string {
  const scale = Math.min(1, maxDimension / Math.max(naturalWidth || 1, naturalHeight || 1));
  const targetW = Math.max(1, Math.round(naturalWidth * scale));
  const targetH = Math.max(1, Math.round(naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable.');
  }
  ctx.drawImage(source, 0, 0, targetW, targetH);
  return canvas.toDataURL('image/jpeg', quality);
}

export async function readBrowserFileAsAttachment(
  file: File,
  source: AttachmentSource = 'upload',
  currentCount = 0
): Promise<IncomingAttachment> {
  const check = validateAttachmentCandidate(file.name, file.type, file.size, currentCount);
  if (!check.ok) {
    throw new Error(check.error);
  }

  const id = `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const kind = check.kind;

  if (kind === 'text') {
    const ext = getFileExtension(file.name);
    const textContent = OFFICE_TEXT_EXTENSIONS.has(ext)
      ? await extractOfficeDocumentText(await file.arrayBuffer(), file.name)
      : (await file.text()).slice(0, MAX_TEXT_ATTACHMENT_CHARS);
    return {
      id,
      name: file.name,
      mimeType: file.type || 'text/plain',
      sizeBytes: file.size,
      kind,
      source,
      textContent,
      textExcerpt: textContent.trim().slice(0, 220),
    };
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  const commaIdx = rawDataUrl.indexOf(',');
  const rawBase64 = commaIdx >= 0 ? rawDataUrl.slice(commaIdx + 1) : rawDataUrl;

  if (kind === 'image') {
    try {
      const img = await loadImageElement(rawDataUrl);
      const previewDataUrl = renderCanvasScaledDataUrl(
        img,
        img.naturalWidth || img.width,
        img.naturalHeight || img.height,
        480,
        0.75
      );
      // Keep full quality for Gemini unless huge (> 2.5MB) or non-standard, in which case scale to 1600px JPEG
      let sendMime = file.type || 'image/png';
      let sendBase64 = rawBase64;
      if (file.size > 2.5 * 1024 * 1024) {
        const scaled = renderCanvasScaledDataUrl(
          img,
          img.naturalWidth || img.width,
          img.naturalHeight || img.height,
          1600,
          0.86
        );
        sendMime = 'image/jpeg';
        sendBase64 = scaled.slice(scaled.indexOf(',') + 1);
      }

      return {
        id,
        name: file.name,
        mimeType: sendMime,
        sizeBytes: file.size,
        kind,
        source,
        dataBase64: sendBase64,
        previewDataUrl,
      };
    } catch {
      return {
        id,
        name: file.name,
        mimeType: file.type || 'image/png',
        sizeBytes: file.size,
        kind,
        source,
        dataBase64: rawBase64,
        previewDataUrl: rawDataUrl.length <= 350_000 ? rawDataUrl : undefined,
      };
    }
  }

  // PDF or Audio
  return {
    id,
    name: file.name,
    mimeType: kind === 'pdf' ? 'application/pdf' : file.type || 'audio/mpeg',
    sizeBytes: file.size,
    kind,
    source,
    dataBase64: rawBase64,
  };
}

function buildScreenAttachmentFromSource(
  source: CanvasImageSource,
  width: number,
  height: number,
  label: string
): IncomingAttachment {
  const fullDataUrl = renderCanvasScaledDataUrl(source, width, height, 1600, 0.85);
  const previewDataUrl = renderCanvasScaledDataUrl(source, width, height, 480, 0.72);
  const base64 = fullDataUrl.slice(fullDataUrl.indexOf(',') + 1);
  const approxBytes = Math.round((base64.length * 3) / 4);
  const timestamp = new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  return {
    id: `scr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: `${label} (${timestamp}).jpg`,
    mimeType: 'image/jpeg',
    sizeBytes: approxBytes,
    kind: 'image',
    source: 'screenshare',
    dataBase64: base64,
    previewDataUrl,
  };
}

export function captureVideoFrameAsAttachment(
  video: HTMLVideoElement,
  label = 'Screen capture'
): IncomingAttachment {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) {
    throw new Error('Screen stream is still initializing — please wait a second.');
  }
  return buildScreenAttachmentFromSource(video, width, height, label);
}

export async function captureScreenStreamFrame(
  video: HTMLVideoElement | null,
  stream: MediaStream | null,
  label = 'Screen capture'
): Promise<IncomingAttachment> {
  if (video && video.videoWidth > 0 && video.videoHeight > 0) {
    return buildScreenAttachmentFromSource(video, video.videoWidth, video.videoHeight, label);
  }

  const videoTrack = stream?.getVideoTracks()[0];
  if (!videoTrack || videoTrack.readyState !== 'live') {
    throw new Error('Screen share active nahi hai — please share screen again.');
  }

  const win = window as unknown as {
    ImageCapture?: new (track: MediaStreamTrack) => {
      grabFrame: () => Promise<ImageBitmap>;
    };
  };
  if (typeof win.ImageCapture === 'function') {
    try {
      const capture = new win.ImageCapture(videoTrack);
      const bitmap = await capture.grabFrame();
      try {
        return buildScreenAttachmentFromSource(bitmap, bitmap.width, bitmap.height, label);
      } finally {
        bitmap.close?.();
      }
    } catch {
      // fall through to video readiness wait
    }
  }

  if (video) {
    if (stream && video.srcObject !== stream) {
      video.srcObject = stream;
    }
    await video.play().catch(() => {});
    const ready = await new Promise<boolean>((resolve) => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        resolve(true);
        return;
      }
      const timeout = window.setTimeout(() => {
        cleanup();
        resolve(video.videoWidth > 0 && video.videoHeight > 0);
      }, 1500);
      const onReady = () => {
        if (video.videoWidth > 0 && video.videoHeight > 0) {
          cleanup();
          resolve(true);
        }
      };
      const cleanup = () => {
        window.clearTimeout(timeout);
        video.removeEventListener('loadedmetadata', onReady);
        video.removeEventListener('loadeddata', onReady);
        video.removeEventListener('canplay', onReady);
      };
      video.addEventListener('loadedmetadata', onReady);
      video.addEventListener('loadeddata', onReady);
      video.addEventListener('canplay', onReady);
    });

    if (ready && video.videoWidth > 0 && video.videoHeight > 0) {
      return buildScreenAttachmentFromSource(video, video.videoWidth, video.videoHeight, label);
    }
  }

  throw new Error('Screen frame abhi ready nahi hua — ek second baad phir try karein.');
}

export interface ScreenShareErrorInfo {
  reason: 'policy-blocked' | 'cancelled' | 'unsupported' | 'unknown';
  message: string;
  showOpenNewTab: boolean;
  showUploadAction: boolean;
}

export function classifyScreenShareError(err: unknown): ScreenShareErrorInfo {
  const name = err instanceof Error ? err.name : '';
  const rawMsg = err instanceof Error ? err.message : String(err ?? '');
  const lower = rawMsg.toLowerCase();

  if (
    lower.includes('permissions policy') ||
    lower.includes('feature policy') ||
    lower.includes('disallowed by') ||
    (name === 'NotAllowedError' && lower.includes('display-capture'))
  ) {
    return {
      reason: 'policy-blocked',
      message:
        'Live Screen Share is embedded preview frame mein block hai (display-capture permission). "Open in New Tab" se live Screen Share turant chalega, ya aap seedhe screenshot Upload / Ctrl+V paste kar sakte hain.',
      showOpenNewTab: true,
      showUploadAction: true,
    };
  }

  if (name === 'NotAllowedError' || name === 'AbortError') {
    return {
      reason: 'cancelled',
      message:
        'Screen share cancel hua ya browser permission nahi mili. Dobara "Screen" dabayein, ya screenshot Upload / Paste (Ctrl+V) karein.',
      showOpenNewTab: false,
      showUploadAction: true,
    };
  }

  if (
    name === 'NotSupportedError' ||
    name === 'TypeError' ||
    name === 'OverconstrainedError' ||
    name === 'NotFoundError'
  ) {
    return {
      reason: 'unsupported',
      message:
        'Is device ya browser mein live Screen Share available nahi hai — aap screenshot Upload button ya Ctrl+V paste se share kar sakte hain.',
      showOpenNewTab: false,
      showUploadAction: true,
    };
  }

  return {
    reason: 'unknown',
    message:
      'Screen share start nahi ho paya. Naye tab mein try karein ya screenshot Upload / Paste (Ctrl+V) karein.',
    showOpenNewTab: true,
    showUploadAction: true,
  };
}

