import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { resourceManager } from './resourceManager.ts';
import type {
  CameraFocalPoint,
  ManhwaAspectMode,
  ManhwaBgmPreset,
  ManhwaModule,
  ManhwaResolution,
  ManhwaScrapedPanel,
  SceneMotionEffect,
} from '../src/types/manhwa.ts';

const execFileAsync = promisify(execFile);

export const MANHWA_CACHE_DIR = path.resolve(os.tmpdir(), 'sovu-manhwa-cache');
export const MANHWA_RENDER_DIR = path.resolve(os.tmpdir(), 'sovu-manhwa-renders');

const MAX_HTML_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_SCRAPE_PANELS = 250;

const ALLOWED_SAFE_FILENAME = /^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp|mp4)$/;

export async function ensureManhwaDirectories(): Promise<void> {
  await fs.mkdir(MANHWA_CACHE_DIR, { recursive: true });
  await fs.mkdir(MANHWA_RENDER_DIR, { recursive: true });
}

export function resolveSafeManhwaAssetPath(filename: string): string | null {
  if (!ALLOWED_SAFE_FILENAME.test(filename)) return null;
  const resolved = path.resolve(MANHWA_CACHE_DIR, filename);
  if (!resolved.startsWith(MANHWA_CACHE_DIR + path.sep)) return null;
  return resolved;
}

export function resolveSafeManhwaRenderPath(filename: string): string | null {
  if (!/^[a-zA-Z0-9_-]+\.mp4$/.test(filename)) return null;
  const resolved = path.resolve(MANHWA_RENDER_DIR, filename);
  if (!resolved.startsWith(MANHWA_RENDER_DIR + path.sep)) return null;
  return resolved;
}

/**
 * Loads a cached manhwa panel and downscales oversized PNG/JPG files into compact crisp JPEGs
 * (~80-180KB) so Gemini Vision always sees 100% of every page without silent skips or 20MB payload limits.
 */
export async function prepareVisionPanelBase64(opts: {
  assetId?: string;
  sourceUrl?: string;
  slicedFromTallStrip?: boolean;
  maxWidth?: number;
  maxInlineBytes?: number;
}): Promise<{ mimeType: string; data: string; resolvedAssetId?: string } | null> {
  let activeAssetId = typeof opts.assetId === 'string' ? opts.assetId : undefined;
  let assetPath = activeAssetId ? resolveSafeManhwaAssetPath(activeAssetId) : null;
  let fileExists = false;

  if (assetPath) {
    try {
      const st = await fs.stat(assetPath);
      fileExists = st.size > 0;
    } catch {
      fileExists = false;
    }
  }

  if (!fileExists && typeof opts.sourceUrl === 'string' && opts.sourceUrl.trim()) {
    try {
      const reFetched = await importPanelUrlsBatch([opts.sourceUrl], Boolean(opts.slicedFromTallStrip));
      if (reFetched[0]?.assetId) {
        activeAssetId = reFetched[0].assetId;
        assetPath = resolveSafeManhwaAssetPath(activeAssetId);
        fileExists = Boolean(assetPath);
      }
    } catch {
      // ignore re-fetch errors
    }
  }

  if (!assetPath || !fileExists) return null;

  try {
    const imgBuf = await fs.readFile(assetPath);
    const ext = path.extname(assetPath).toLowerCase();
    const origMime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    const maxBytes = opts.maxInlineBytes ?? 420 * 1024;
    if (imgBuf.length <= maxBytes) {
      return { mimeType: origMime, data: imgBuf.toString('base64'), resolvedAssetId: activeAssetId };
    }

    const maxW = Math.max(480, Math.min(1280, Math.round(opts.maxWidth ?? 920)));
    const tmpJpg = path.resolve(
      os.tmpdir(),
      `sovu-vis-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`
    );
    try {
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-i',
          assetPath,
          '-vf',
          `scale='min(${maxW},iw)':-2`,
          '-q:v',
          '4',
          tmpJpg,
        ],
        { timeout: 12_000 }
      );
      const compactBuf = await fs.readFile(tmpJpg);
      if (compactBuf.length > 0 && compactBuf.length <= 3 * 1024 * 1024) {
        return {
          mimeType: 'image/jpeg',
          data: compactBuf.toString('base64'),
          resolvedAssetId: activeAssetId,
        };
      }
    } finally {
      await fs.rm(tmpJpg, { force: true }).catch(() => {});
    }

    if (imgBuf.length <= 4 * 1024 * 1024) {
      return { mimeType: origMime, data: imgBuf.toString('base64'), resolvedAssetId: activeAssetId };
    }
  } catch {
    return null;
  }

  return null;
}

function isPrivateOrBlockedIp(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, '').toLowerCase();
  if (!clean) return true;

  if (clean.startsWith('::ffff:')) {
    return isPrivateOrBlockedIp(clean.slice(7));
  }

  const version = net.isIP(clean);
  if (version === 4) {
    const parts = clean.split('.').map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  if (version === 6) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('fe80:') || clean.startsWith('fc') || clean.startsWith('fd')) return true;
    return false;
  }

  return true;
}

export async function assertSafeExternalHttpUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid URL format. Please enter a valid https:// manhwa chapter URL.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are allowed.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('URLs containing embedded credentials are not allowed.');
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Local or internal hostnames cannot be scraped.');
  }

  if (net.isIP(host)) {
    if (isPrivateOrBlockedIp(host)) {
      throw new Error('Private or reserved IP addresses cannot be accessed.');
    }
    return parsed;
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    throw new Error(`Unable to resolve host "${host}". Check the URL and try again.`);
  }

  if (!addresses || addresses.length === 0) {
    throw new Error(`Host "${host}" returned no reachable addresses.`);
  }

  for (const entry of addresses) {
    if (isPrivateOrBlockedIp(entry.address)) {
      throw new Error(`Blocked non-public network address for "${host}".`);
    }
  }

  return parsed;
}

async function safeFetchWithRedirects(
  rawUrl: string,
  opts: {
    headers?: Record<string, string>;
    timeoutMs?: number;
    maxBytes?: number;
  } = {}
): Promise<{ finalUrl: string; contentType: string; buffer: Buffer }> {
  let currentUrl = (await assertSafeExternalHttpUrl(rawUrl)).toString();
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const maxBytes = opts.maxBytes ?? MAX_HTML_BYTES;

  for (let hop = 0; hop < 4; hop += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/json,image/avif,image/webp,image/*,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          ...(opts.headers ?? {}),
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          throw new Error(`HTTP ${response.status} redirect missing location.`);
        }
        const resolvedNext = new URL(location, currentUrl).toString();
        currentUrl = (await assertSafeExternalHttpUrl(resolvedNext)).toString();
        continue;
      }

      if (!response.ok) {
        throw new Error(`Site returned HTTP ${response.status} for ${new URL(currentUrl).hostname}.`);
      }

      const contentLen = Number(response.headers.get('content-length') || '0');
      if (contentLen > maxBytes) {
        throw new Error(`Remote file exceeds ${(maxBytes / (1024 * 1024)).toFixed(0)}MB limit.`);
      }

      const reader = response.body?.getReader();
      if (!reader) {
        const arr = new Uint8Array(await response.arrayBuffer());
        return {
          finalUrl: currentUrl,
          contentType: response.headers.get('content-type') || '',
          buffer: Buffer.from(arr.slice(0, maxBytes)),
        };
      }

      const chunks: Buffer[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel();
            throw new Error(`Downloaded payload exceeded ${(maxBytes / (1024 * 1024)).toFixed(0)}MB.`);
          }
          chunks.push(Buffer.from(value));
        }
      }

      return {
        finalUrl: currentUrl,
        contentType: response.headers.get('content-type') || '',
        buffer: Buffer.concat(chunks),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error('Too many redirects while fetching URL.');
}

function detectImageExtension(buf: Buffer): 'jpg' | 'png' | 'webp' | null {
  if (buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return 'png';
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

export function readImageDimensionsFromBuffer(
  buf: Buffer,
  ext: 'jpg' | 'png' | 'webp'
): { width: number; height: number } | null {
  try {
    if (ext === 'png' && buf.length >= 24) {
      const width = buf.readUInt32BE(16);
      const height = buf.readUInt32BE(20);
      if (width > 0 && height > 0) return { width, height };
    }

    if (ext === 'jpg') {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) {
          i += 1;
          continue;
        }
        const marker = buf[i + 1];
        if (
          marker === 0xc0 ||
          marker === 0xc1 ||
          marker === 0xc2 ||
          marker === 0xc3
        ) {
          const height = buf.readUInt16BE(i + 5);
          const width = buf.readUInt16BE(i + 7);
          if (width > 0 && height > 0) return { width, height };
          break;
        }
        if (marker === 0xd8 || marker === 0xd9) {
          i += 2;
          continue;
        }
        const segLen = buf.readUInt16BE(i + 2);
        if (segLen < 2) break;
        i += 2 + segLen;
      }
    }

    if (ext === 'webp' && buf.length >= 30) {
      const chunkHeader = buf.subarray(12, 16).toString('ascii');
      if (chunkHeader === 'VP8 ' && buf.length >= 30) {
        const width = buf.readUInt16LE(26) & 0x3fff;
        const height = buf.readUInt16LE(28) & 0x3fff;
        if (width > 0 && height > 0) return { width, height };
      } else if (chunkHeader === 'VP8L' && buf.length >= 25) {
        const b1 = buf[21];
        const b2 = buf[22];
        const b3 = buf[23];
        const b4 = buf[24];
        const width = 1 + (((b2 & 0x3f) << 8) | b1);
        const height = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6));
        if (width > 0 && height > 0) return { width, height };
      } else if (chunkHeader === 'VP8X' && buf.length >= 30) {
        const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
        const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
        if (width > 0 && height > 0) return { width, height };
      }
    }
  } catch {
    return null;
  }
  return null;
}

async function probeImageDimensions(filePath: string): Promise<{ width: number; height: number }> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height',
        '-of',
        'csv=s=x:p=0',
        filePath,
      ],
      { timeout: 6000 }
    );
    const match = stdout.trim().match(/^(\d+)x(\d+)/);
    if (match) {
      return { width: Number(match[1]), height: Number(match[2]) };
    }
  } catch {
    // fallback
  }
  return { width: 1280, height: 720 };
}

function isLikelyComicPanelUrl(urlStr: string): boolean {
  const lower = urlStr.toLowerCase();
  if (lower.startsWith('data:')) return false;
  if (lower.endsWith('.svg') || lower.includes('.svg?')) return false;
  const junkTokens = [
    'logo',
    'favicon',
    'avatar',
    'emoji',
    'discord',
    'patreon',
    'paypal',
    'kofi',
    'banner-ad',
    'doubleclick',
    'googlesyndication',
    'pixel.gif',
    'spinner',
    'placeholder',
    'loading.',
    '/themes/',
    '/assets/images/logo',
  ];
  if (junkTokens.some((tok) => lower.includes(tok))) return false;
  return true;
}

function extractTitleFromHtml(html: string, fallbackHost: string): string {
  const ogMatch = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
    ?? html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i);
  if (ogMatch?.[1]) {
    return ogMatch[1].replace(/\s+/g, ' ').trim().slice(0, 100);
  }
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch?.[1]) {
    return titleMatch[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 100);
  }
  return `Manhwa from ${fallbackHost}`;
}

function extractImageCandidatesFromHtml(html: string, baseUrl: string): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];

  const pushCandidate = (raw: string | undefined) => {
    if (!raw) return;
    let cleaned = raw
      .trim()
      .replace(/&amp;/g, '&')
      .replace(/\\u002F/gi, '/')
      .replace(/\\\//g, '/');
    if (!cleaned || cleaned.startsWith('data:')) return;
    if (cleaned.includes(' ')) {
      cleaned = cleaned.split(/\s+/)[0];
    }
    try {
      const resolved = new URL(cleaned, baseUrl).toString();
      if (!/^https?:\/\//i.test(resolved)) return;
      if (!isLikelyComicPanelUrl(resolved)) return;
      if (!seen.has(resolved)) {
        seen.add(resolved);
        ordered.push(resolved);
      }
    } catch {
      // ignore invalid url
    }
  };

  // Prioritize lazy reader attributes first, then src / srcset
  const imgTagRegex = /<(?:img|source)\b([^>]*?)>/gi;
  let imgMatch: RegExpExecArray | null;
  while ((imgMatch = imgTagRegex.exec(html)) !== null) {
    const attrs = imgMatch[1];
    const dataSrcMatch = attrs.match(
      /(?:data-src|data-lazy-src|data-original|data-cfsrc|data-url|data-full-url)\s*=\s*["']([^"']+)["']/i
    );
    const srcMatch = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    const srcsetMatch = attrs.match(/\bsrcset\s*=\s*["']([^"']+)["']/i);

    if (dataSrcMatch?.[1]) {
      pushCandidate(dataSrcMatch[1]);
    } else if (srcMatch?.[1]) {
      pushCandidate(srcMatch[1]);
    } else if (srcsetMatch?.[1]) {
      const firstEntry = srcsetMatch[1].split(',')[0]?.trim();
      pushCandidate(firstEntry);
    }
  }

  // Also scan embedded JSON/script arrays for comic page URLs
  const jsonImageRegex = /"(https?:\\?\/\\?\/[^"\s<>]+?\.(?:jpg|jpeg|png|webp)(?:\?[^"\s<>]*)?)"/gi;
  let jsonMatch: RegExpExecArray | null;
  while ((jsonMatch = jsonImageRegex.exec(html)) !== null) {
    pushCandidate(jsonMatch[1]);
  }

  return ordered;
}

export async function processImageBufferIntoLaptopPanels(
  buffer: Buffer,
  sourceUrl?: string,
  autoSliceTallStrips = true
): Promise<ManhwaScrapedPanel[]> {
  await ensureManhwaDirectories();
  const ext = detectImageExtension(buffer);
  if (!ext) {
    throw new Error('Unsupported or unreadable image format (only JPG, PNG, WebP allowed).');
  }

  const baseId = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  const rawFileName = `raw-${baseId}.${ext}`;
  const rawFilePath = resolveSafeManhwaAssetPath(rawFileName)!;
  await fs.writeFile(rawFilePath, buffer);

  const dims = readImageDimensionsFromBuffer(buffer, ext) ?? (await probeImageDimensions(rawFilePath));
  const { width, height } = dims;

  if (width < 180 || height < 180) {
    await fs.unlink(rawFilePath).catch(() => {});
    return [];
  }

  // Tall phone-style webtoon strip check -> slice cleanly into laptop-friendly 4:3 / 16:10 story segments!
  const isTallMobileStrip = autoSliceTallStrips && height > width * 1.45 && height >= 1050;
  if (!isTallMobileStrip) {
    return [
      {
        assetId: rawFileName,
        imageUrl: `/api/manhwa/asset/${rawFileName}`,
        sourceUrl,
        naturalWidth: width,
        naturalHeight: height,
        slicedFromTallStrip: false,
      },
    ];
  }

  // Calculate crisp horizontal/landscape slice geometry with subtle vertical overlap so faces/speech aren't split badly
  const sliceHeight = Math.max(360, Math.min(height, Math.round(width * 0.72)));
  const stepY = Math.max(240, Math.round(sliceHeight * 0.85));
  const panels: ManhwaScrapedPanel[] = [];

  for (let y = 0, idx = 0; y < height && idx < 7; y += stepY, idx += 1) {
    const remaining = height - y;
    const effectiveY = remaining < sliceHeight && y > 0 ? Math.max(0, height - sliceHeight) : y;
    const effectiveH = Math.min(sliceHeight, height - effectiveY);
    if (effectiveH < 240) break;

    const sliceName = `slice-${baseId}-${idx + 1}.jpg`;
    const slicePath = resolveSafeManhwaAssetPath(sliceName)!;

    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-i',
        rawFilePath,
        '-vf',
        `crop=${width}:${effectiveH}:0:${effectiveY}`,
        '-q:v',
        '2',
        slicePath,
      ],
      { timeout: 12_000 }
    );

    const stat = await fs.stat(slicePath);
    // Skip blank solid white/black divider strips
    if (stat.size < 6500) {
      await fs.unlink(slicePath).catch(() => {});
    } else {
      panels.push({
        assetId: sliceName,
        imageUrl: `/api/manhwa/asset/${sliceName}`,
        sourceUrl,
        naturalWidth: width,
        naturalHeight: effectiveH,
        slicedFromTallStrip: true,
      });
    }

    if (effectiveY + effectiveH >= height) break;
  }

  if (panels.length > 0) {
    await fs.unlink(rawFilePath).catch(() => {});
    return panels;
  }

  return [
    {
      assetId: rawFileName,
      imageUrl: `/api/manhwa/asset/${rawFileName}`,
      sourceUrl,
      naturalWidth: width,
      naturalHeight: height,
      slicedFromTallStrip: false,
    },
  ];
}

export async function scrapeManhwaFromUrl(
  rawUrl: string,
  autoSliceTallStrips = true
): Promise<{
  title: string;
  sourceUrl: string;
  panels: ManhwaScrapedPanel[];
  skippedCount: number;
}> {
  await ensureManhwaDirectories();
  const parsed = await assertSafeExternalHttpUrl(rawUrl);

  let title = `Manhwa Chapter (${parsed.hostname})`;
  let candidateUrls: string[] = [];
  let refererForImages = parsed.toString();

  // Special support for MangaDex chapter URLs (SPA pages backed by public at-home API)
  const mangadexMatch = parsed.hostname.includes('mangadex.org')
    ? parsed.pathname.match(/\/chapter\/([a-f0-9-]{36})/i)
    : null;

  if (mangadexMatch?.[1]) {
    const chapterId = mangadexMatch[1];
    const [chapterMetaRes, atHomeRes] = await Promise.all([
      safeFetchWithRedirects(`https://api.mangadex.org/chapter/${chapterId}`).catch(() => null),
      safeFetchWithRedirects(`https://api.mangadex.org/at-home/server/${chapterId}`),
    ]);

    if (chapterMetaRes) {
      try {
        const metaJson = JSON.parse(chapterMetaRes.buffer.toString('utf8')) as {
          data?: { attributes?: { chapter?: string; title?: string } };
        };
        const ch = metaJson.data?.attributes?.chapter;
        const t = metaJson.data?.attributes?.title;
        title = `Chapter ${ch || '?'}${t ? ` · ${t}` : ''}`.trim();
      } catch {
        // ignore metadata parse error
      }
    }

    const atHomeJson = JSON.parse(atHomeRes.buffer.toString('utf8')) as {
      baseUrl?: string;
      chapter?: { hash?: string; data?: string[]; dataSaver?: string[] };
    };
    const base = atHomeJson.baseUrl;
    const hash = atHomeJson.chapter?.hash;
    const files = atHomeJson.chapter?.data ?? atHomeJson.chapter?.dataSaver ?? [];
    if (base && hash && files.length > 0) {
      candidateUrls = files.map((file) => `${base}/data/${hash}/${file}`);
      refererForImages = 'https://mangadex.org/';
    }
  } else {
    const htmlRes = await safeFetchWithRedirects(parsed.toString(), { maxBytes: MAX_HTML_BYTES });

    // If user pasted a direct image URL!
    const directExt = detectImageExtension(htmlRes.buffer);
    if (directExt) {
      const directPanels = await processImageBufferIntoLaptopPanels(
        htmlRes.buffer,
        htmlRes.finalUrl,
        autoSliceTallStrips
      );
      return {
        title: `Direct Manhwa Panel (${parsed.hostname})`,
        sourceUrl: htmlRes.finalUrl,
        panels: directPanels,
        skippedCount: 0,
      };
    }

    const html = htmlRes.buffer.toString('utf8');
    title = extractTitleFromHtml(html, parsed.hostname);
    candidateUrls = extractImageCandidatesFromHtml(html, htmlRes.finalUrl);
    refererForImages = htmlRes.finalUrl;
  }

  if (candidateUrls.length === 0) {
    throw new Error(
      'No comic panels were found on this page (the site may render via Cloudflare or JavaScript protection). Try another chapter link or use Import Image URLs / Upload Chapter Pages.'
    );
  }

  const limitedCandidates = candidateUrls.slice(0, MAX_SCRAPE_PANELS);
  const panels: ManhwaScrapedPanel[] = [];
  let skippedCount = 0;

  // Fetch up to 3 panels at a time to stay polite & fast
  for (let i = 0; i < limitedCandidates.length; i += 3) {
    const batch = limitedCandidates.slice(i, i + 3);
    const results = await Promise.all(
      batch.map(async (imgUrl) => {
        try {
          const imgRes = await safeFetchWithRedirects(imgUrl, {
            headers: { Referer: refererForImages },
            timeoutMs: 12_000,
            maxBytes: MAX_IMAGE_BYTES,
          });
          return await processImageBufferIntoLaptopPanels(
            imgRes.buffer,
            imgUrl,
            autoSliceTallStrips
          );
        } catch {
          skippedCount += 1;
          return [];
        }
      })
    );

    for (const group of results) {
      panels.push(...group);
    }
  }

  if (panels.length === 0) {
    throw new Error(
      'Chapter images were blocked by the remote host hotlink/Cloudflare protection. You can drag & drop or upload the chapter pages directly below!'
    );
  }

  return {
    title,
    sourceUrl: parsed.toString(),
    panels,
    skippedCount,
  };
}

export async function importPanelUrlsBatch(
  urls: string[],
  autoSliceTallStrips = true
): Promise<ManhwaScrapedPanel[]> {
  await ensureManhwaDirectories();
  const cleanUrls = urls.map((u) => u.trim()).filter(Boolean).slice(0, MAX_SCRAPE_PANELS);
  const panels: ManhwaScrapedPanel[] = [];

  for (let i = 0; i < cleanUrls.length; i += 3) {
    const batch = cleanUrls.slice(i, i + 3);
    const results = await Promise.all(
      batch.map(async (u) => {
        const res = await safeFetchWithRedirects(u, {
          timeoutMs: 12_000,
          maxBytes: MAX_IMAGE_BYTES,
        });
        return processImageBufferIntoLaptopPanels(res.buffer, u, autoSliceTallStrips);
      })
    );
    for (const grp of results) panels.push(...grp);
  }

  return panels;
}

function toEven(val: number, minVal = 64): number {
  const n = Math.max(minVal, Math.round(val));
  return n - (n % 2);
}

function buildMotionFilterExpr(
  motion: SceneMotionEffect,
  frames30: number,
  outW: number,
  outH: number,
  focalPoint?: CameraFocalPoint
): string {
  const f = Math.max(30, frames30);
  const p = `(on/${f})`;

  const clampPct = (v: unknown, fb: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(15, Math.min(85, n)) : fb;
  };
  let sx = clampPct(focalPoint?.startX, 50) / 100;
  let sy = clampPct(focalPoint?.startY, 38) / 100;
  let ex = clampPct(focalPoint?.endX, 50) / 100;
  let ey = clampPct(focalPoint?.endY, 46) / 100;

  let z = `min(1.06+0.14*${p},1.22)`;

  switch (motion) {
    case 'slow_zoom_in':
      z = `min(1.06+0.14*${p},1.22)`;
      break;
    case 'slow_zoom_out':
      z = `max(1.22-0.14*${p},1.06)`;
      break;
    case 'pan_up':
      z = `1.16`;
      if (Math.abs(ey - sy) < 0.08) {
        sy = Math.min(0.82, Math.max(0.65, sy));
        ey = Math.max(0.18, sy - 0.36);
      }
      break;
    case 'pan_down':
      z = `1.16`;
      if (Math.abs(ey - sy) < 0.08) {
        sy = Math.max(0.18, Math.min(0.35, sy));
        ey = Math.min(0.82, sy + 0.36);
      }
      break;
    case 'pan_across':
      z = `1.16`;
      if (Math.abs(ex - sx) < 0.08) {
        sx = 0.25;
        ex = 0.75;
      }
      break;
    default:
      z = `min(1.06+0.14*${p},1.22)`;
      break;
  }

  const fx = `(${sx.toFixed(3)}+(${(ex - sx).toFixed(3)})*${p})`;
  const fy = `(${sy.toFixed(3)}+(${(ey - sy).toFixed(3)})*${p})`;
  const x = `clip(iw*${fx}-iw/(2*zoom),0,iw-iw/zoom)`;
  const y = `clip(ih*${fy}-ih/(2*zoom),0,ih-ih/zoom)`;

  return `zoompan=z='${z}':x='${x}':y='${y}':d=${f}:s=${outW}x${outH}:fps=30`;
}

function formatSrtTimestamp(sec: number): string {
  const msTotal = Math.max(0, Math.round(sec * 1000));
  const hours = Math.floor(msTotal / 3600000);
  const mins = Math.floor((msTotal % 3600000) / 60000);
  const secs = Math.floor((msTotal % 60000) / 1000);
  const ms = msTotal % 1000;
  return `${hours.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}:${secs
    .toString()
    .padStart(2, '0')},${ms.toString().padStart(3, '0')}`;
}

function escapeFilterPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

export async function getWavDurationSeconds(wavPath: string): Promise<number | null> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        wavPath,
      ],
      { timeout: 6000 }
    );
    const val = Number.parseFloat(stdout.trim());
    return Number.isFinite(val) && val > 0.2 ? val : null;
  } catch {
    return null;
  }
}

export interface SceneRenderInput {
  imagePath: string;
  naturalWidth: number;
  naturalHeight: number;
  motion: SceneMotionEffect;
  focalPoint?: CameraFocalPoint;
  durationSec: number;
  subtitle: string;
  wavAudioPath?: string;
}

function getBgmSynthConfig(preset: ManhwaBgmPreset): {
  expr: string;
  lowpassHz: number;
  volume: number;
} | null {
  switch (preset) {
    case 'dark_tense':
      return {
        expr: '0.45*sin(2*PI*65.41*t)+0.28*sin(2*PI*98.00*t)+0.18*sin(2*PI*130.81*t)*(0.55+0.45*sin(2*PI*0.75*t))|0.45*sin(2*PI*65.41*t+0.3)+0.28*sin(2*PI*98.00*t)+0.18*sin(2*PI*138.59*t)*(0.55+0.45*cos(2*PI*0.75*t))',
        lowpassHz: 520,
        volume: 0.06,
      };
    case 'emotional':
      return {
        expr: '0.42*sin(2*PI*130.81*t)+0.30*sin(2*PI*196.00*t)+0.22*sin(2*PI*246.94*t)*(0.6+0.4*sin(2*PI*0.22*t))|0.42*sin(2*PI*130.81*t+0.4)+0.30*sin(2*PI*196.00*t)+0.22*sin(2*PI*293.66*t)*(0.6+0.4*cos(2*PI*0.22*t))',
        lowpassHz: 820,
        volume: 0.055,
      };
    case 'soft_story':
      return {
        expr: '0.44*sin(2*PI*110.00*t)+0.30*sin(2*PI*164.81*t)+0.20*sin(2*PI*220.00*t)*(0.65+0.35*sin(2*PI*0.18*t))|0.44*sin(2*PI*110.00*t+0.35)+0.30*sin(2*PI*164.81*t)+0.20*sin(2*PI*246.94*t)*(0.65+0.35*cos(2*PI*0.18*t))',
        lowpassHz: 700,
        volume: 0.055,
      };
    case 'none':
    default:
      return null;
  }
}

function buildYouTubeRecapFilterGraph(opts: {
  outW: number;
  outH: number;
  panelW: number;
  panelH: number;
  aspectMode: ManhwaAspectMode;
  motion: SceneMotionEffect;
  focalPoint?: CameraFocalPoint;
  frames30: number;
}): string {
  const {
    outW,
    outH,
    panelW,
    panelH,
    aspectMode,
    motion,
    focalPoint,
    frames30,
  } = opts;

  const offsetX = Math.max(0, Math.round((outW - panelW) / 2));
  const offsetY = Math.max(0, Math.round((outH - panelH) / 2));

  // Crisp YouTube story-guided camera glide & zoom onto narrated character/action
  const scalePanelW = toEven(panelW * 1.24, panelW + 24);
  const scalePanelH = toEven(panelH * 1.24, panelH + 24);
  const zp = buildMotionFilterExpr(motion, frames30, panelW, panelH, focalPoint);

  if (aspectMode === 'laptop_crop') {
    return `[0:v]trim=end_frame=1,scale=${scalePanelW}:${scalePanelH}:force_original_aspect_ratio=increase,crop=${scalePanelW}:${scalePanelH},${zp},setsar=1`;
  }
  const blurAmt = aspectMode === 'laptop_split' ? '22:3' : '18:2';
  const brightAmt = aspectMode === 'laptop_split' ? '-0.22' : '-0.18';
  return (
    `[0:v]trim=end_frame=1,scale=${outW}:${outH}:force_original_aspect_ratio=increase,crop=${outW}:${outH},boxblur=${blurAmt},eq=brightness=${brightAmt}:saturation=1.10,loop=loop=${frames30}:size=1:start=0,setpts=N/(30*TB)[bg];` +
    `[0:v]trim=end_frame=1,scale=${scalePanelW}:${scalePanelH}:force_original_aspect_ratio=increase,crop=${scalePanelW}:${scalePanelH},${zp}[fg];` +
    `[bg][fg]overlay=${offsetX}:${offsetY},setsar=1`
  );
}

const YOUTUBE_XFADE_TRANSITIONS = ['fade', 'smoothleft', 'fade', 'smoothright'];

async function stitchClipsWithXfade(
  clipPaths: string[],
  clipDurations: number[],
  renderFilePath: string
): Promise<number | null> {
  const xfadeDur = 0.24;
  if (clipPaths.length < 2 || clipDurations.some((d) => d < 1.2)) {
    return null;
  }

  const args: string[] = ['-y'];
  for (const cp of clipPaths) {
    args.push('-i', cp);
  }

  const filters: string[] = [];
  let currentVideo = '[0:v]';
  let currentAudio = '[0:a]';
  let elapsed = clipDurations[0];

  for (let i = 1; i < clipPaths.length; i += 1) {
    const offset = Math.max(0.4, elapsed - xfadeDur);
    const trans = YOUTUBE_XFADE_TRANSITIONS[(i - 1) % YOUTUBE_XFADE_TRANSITIONS.length];
    const nextV = i === clipPaths.length - 1 ? '[vfinal]' : `[vx${i}]`;
    const nextA = i === clipPaths.length - 1 ? '[afinal]' : `[ax${i}]`;

    filters.push(
      `${currentVideo}[${i}:v]xfade=transition=${trans}:duration=${xfadeDur}:offset=${offset.toFixed(3)}${nextV}`
    );
    filters.push(`${currentAudio}[${i}:a]acrossfade=d=${xfadeDur}:c1=tri:c2=tri${nextA}`);

    currentVideo = nextV;
    currentAudio = nextA;
    elapsed = offset + clipDurations[i];
  }

  const threads = resourceManager.getPolicy().ffmpegThreads;
  args.push(
    '-threads',
    String(threads),
    '-filter_complex',
    filters.join(';'),
    '-map',
    '[vfinal]',
    '-map',
    '[afinal]',
    '-r',
    '30',
    '-video_track_timescale',
    '90000',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '160k',
    '-ar',
    '44100',
    '-ac',
    '2',
    '-movflags',
    '+faststart',
    renderFilePath
  );

  await execFileAsync('ffmpeg', args, { timeout: 120_000 });
  return elapsed;
}

export async function renderModuleMp4WithFfmpeg(opts: {
  module: Pick<ManhwaModule, 'id' | 'aspectMode' | 'resolution' | 'showSubtitles' | 'bgmPreset'>;
  scenes: SceneRenderInput[];
}): Promise<{
  renderFileName: string;
  renderFilePath: string;
  totalDurationSec: number;
  sizeBytes: number;
}> {
  return resourceManager.runExclusive(`Render ${opts.module.id}`, async () => {
    await ensureManhwaDirectories();

  const outW = opts.module.resolution === '720p' ? 1280 : 1920;
  const outH = opts.module.resolution === '720p' ? 720 : 1080;
  const aspectMode: ManhwaAspectMode = opts.module.aspectMode;
  const bgmConfig = getBgmSynthConfig(opts.module.bgmPreset ?? 'soft_story');

  const jobId = `job-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  const jobDir = path.resolve(MANHWA_RENDER_DIR, jobId);
  await fs.mkdir(jobDir, { recursive: true });

  const clipPaths: string[] = [];
  const clipDurations: number[] = [];
  let totalDurationSec = 0;

  try {
    for (let i = 0; i < opts.scenes.length; i += 1) {
      const sc = opts.scenes[i];
      let duration = Math.max(2.6, Math.min(95, sc.durationSec));
      if (sc.wavAudioPath) {
        const wavDur = await getWavDurationSeconds(sc.wavAudioPath);
        if (wavDur) {
          duration = Math.max(duration, wavDur + 0.35);
        }
      }
      totalDurationSec += duration;
      clipDurations.push(duration);

      const frames30 = Math.max(75, Math.round(duration * 30));
      const clipPath = path.resolve(jobDir, `clip-${i}.mp4`);

      // Compute crisp aspect-preserved panel geometry inside 16:9 YouTube canvas
      const aspect = Math.max(0.35, sc.naturalWidth / Math.max(1, sc.naturalHeight));
      const padFrac = aspectMode === 'laptop_split' ? 0.95 : 0.92;
      const padH = Math.round(outH * padFrac);
      let fgW = Math.round(padH * aspect);
      let fgH = padH;
      if (fgW > Math.round(outW * padFrac)) {
        fgW = Math.round(outW * padFrac);
        fgH = Math.round(fgW / aspect);
      }
      fgW = toEven(fgW, 320);
      fgH = toEven(fgH, 240);

      const panelW = aspectMode === 'laptop_crop' ? outW : fgW;
      const panelH = aspectMode === 'laptop_crop' ? outH : fgH;

      const filterGraph = buildYouTubeRecapFilterGraph({
        outW,
        outH,
        panelW,
        panelH,
        aspectMode,
        motion: sc.motion,
        focalPoint: sc.focalPoint,
        frames30,
      });

      let srtPath: string | null = null;
      const cleanSub = (sc.subtitle || '').replace(/\s+/g, ' ').trim().slice(0, 140);
      if (opts.module.showSubtitles && cleanSub) {
        srtPath = path.resolve(jobDir, `sub-${i}.srt`);
        const srtContent = `1\n${formatSrtTimestamp(0.15)} --> ${formatSrtTimestamp(Math.max(1.2, duration - 0.15))}\n${cleanSub}\n`;
        await fs.writeFile(srtPath, srtContent, 'utf8');
      }

      const runSceneEncode = async (withSubtitles: boolean) => {
        const subSuffix =
          withSubtitles && srtPath
            ? `,subtitles='${escapeFilterPath(srtPath)}':force_style='FontName=Noto Sans Display,FontSize=20,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BackColour=&H99000000,BorderStyle=3,Outline=1,Shadow=0,MarginV=34'`
            : '';

        const fadeOutStart = Math.max(0.2, duration - 0.35).toFixed(2);
        const durStr = duration.toFixed(2);
        const audioFilter = bgmConfig
          ? `;[1:a]aresample=44100,aformat=channel_layouts=stereo,apad=whole_dur=${durStr}[voice];[2:a]lowpass=f=${bgmConfig.lowpassHz},volume=${bgmConfig.volume},afade=t=in:d=0.35,afade=t=out:st=${fadeOutStart}:d=0.35[bgm];[voice][bgm]amix=inputs=2:duration=longest:normalize=0,atrim=0:${durStr}[aout]`
          : `;[1:a]aresample=44100,aformat=channel_layouts=stereo,apad=whole_dur=${durStr},atrim=0:${durStr}[aout]`;

        const finalGraph = `${filterGraph}${subSuffix}[vout]${audioFilter}`;

        const args: string[] = ['-y', '-i', sc.imagePath];

        if (sc.wavAudioPath) {
          args.push('-i', sc.wavAudioPath);
        } else {
          args.push('-f', 'lavfi', '-t', durStr, '-i', 'anullsrc=r=44100:cl=stereo');
        }

        if (bgmConfig) {
          args.push(
            '-f',
            'lavfi',
            '-t',
            durStr,
            '-i',
            `aevalsrc=${bgmConfig.expr}:s=44100:c=stereo`
          );
        }

        const threads = resourceManager.getPolicy().ffmpegThreads;
        args.push(
          '-threads',
          String(threads),
          '-filter_complex',
          finalGraph,
          '-map',
          '[vout]',
          '-map',
          '[aout]',
          '-t',
          durStr,
          '-r',
          '30',
          '-video_track_timescale',
          '90000',
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '20',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '160k',
          '-ar',
          '44100',
          '-ac',
          '2',
          '-shortest',
          clipPath
        );

        await execFileAsync('ffmpeg', args, { timeout: 90_000 });
      };

      try {
        await runSceneEncode(Boolean(srtPath));
      } catch (subErr) {
        if (srtPath) {
          await runSceneEncode(false);
        } else {
          throw subErr;
        }
      }

      clipPaths.push(clipPath);
      await resourceManager.enforceMemoryAndThermalGuard();
    }

    const renderFileName = `sovu-manhwa-${Date.now().toString(36)}-${crypto
      .randomBytes(3)
      .toString('hex')}.mp4`;
    const renderFilePath = resolveSafeManhwaRenderPath(renderFileName)!;

    if (clipPaths.length === 1) {
      await fs.copyFile(clipPaths[0], renderFilePath);
    } else {
      let xfadeStitched = false;
      try {
        const stitchedDur = await stitchClipsWithXfade(clipPaths, clipDurations, renderFilePath);
        if (stitchedDur !== null) {
          totalDurationSec = stitchedDur;
          xfadeStitched = true;
        }
      } catch {
        xfadeStitched = false;
      }

      if (!xfadeStitched) {
        const concatListPath = path.resolve(jobDir, 'concat.txt');
        const concatBody = clipPaths
          .map((p) => `file '${p.replace(/'/g, "'\\''")}'`)
          .join('\n');
        await fs.writeFile(concatListPath, concatBody, 'utf8');

        await execFileAsync(
          'ffmpeg',
          [
            '-y',
            '-f',
            'concat',
            '-safe',
            '0',
            '-i',
            concatListPath,
            '-c',
            'copy',
            '-movflags',
            '+faststart',
            renderFilePath,
          ],
          { timeout: 60_000 }
        );
      }
    }

    const stat = await fs.stat(renderFilePath);
    return {
      renderFileName,
      renderFilePath,
      totalDurationSec: Math.round(totalDurationSec * 10) / 10,
      sizeBytes: stat.size,
    };
  } finally {
    await fs.rm(jobDir, { recursive: true, force: true }).catch(() => {});
  }
  });
}

async function getVideoDurationSeconds(mp4Path: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        mp4Path,
      ],
      { timeout: 10_000 }
    );
    const val = Number.parseFloat(stdout.trim());
    return Number.isFinite(val) && val > 0 ? val : 0;
  } catch {
    return 0;
  }
}

/**
 * Concatenates multiple rendered module MP4s into ONE continuous 30-min / 60-min Master MP4
 * via FFmpeg `-f concat -c copy` (zero re-encoding, near-zero RAM/CPU, finishes in ~1-2s).
 */
export async function mergeRenderedModulesMp4(fileNames: string[]): Promise<{
  renderFileName: string;
  renderFilePath: string;
  totalDurationSec: number;
  sizeBytes: number;
}> {
  return resourceManager.runExclusive('Merge Full Story MP4', async () => {
    await ensureManhwaDirectories();

    const safePaths: string[] = [];
    for (const rawName of fileNames) {
      const p = resolveSafeManhwaRenderPath(rawName);
      if (!p) throw new Error(`Invalid module file name: ${rawName}`);
      await fs.access(p);
      safePaths.push(p);
    }

    if (safePaths.length === 0) {
      throw new Error('No rendered module MP4 files supplied for merging.');
    }

    const masterFileName = `sovu-fullstory-${Date.now().toString(36)}-${crypto
      .randomBytes(3)
      .toString('hex')}.mp4`;
    const masterFilePath = resolveSafeManhwaRenderPath(masterFileName)!;

    if (safePaths.length === 1) {
      await fs.copyFile(safePaths[0], masterFilePath);
      const dur = await getVideoDurationSeconds(masterFilePath);
      const st = await fs.stat(masterFilePath);
      return {
        renderFileName: masterFileName,
        renderFilePath: masterFilePath,
        totalDurationSec: Math.round(dur * 10) / 10,
        sizeBytes: st.size,
      };
    }

    const listPath = path.resolve(MANHWA_RENDER_DIR, `merge-${Date.now().toString(36)}.txt`);
    try {
      const concatBody = safePaths
        .map((p) => `file '${p.replace(/'/g, "'\\''")}'`)
        .join('\n');
      await fs.writeFile(listPath, concatBody, 'utf8');

      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          listPath,
          '-c',
          'copy',
          '-movflags',
          '+faststart',
          masterFilePath,
        ],
        { timeout: 120_000 }
      );

      const dur = await getVideoDurationSeconds(masterFilePath);
      const st = await fs.stat(masterFilePath);
      return {
        renderFileName: masterFileName,
        renderFilePath: masterFilePath,
        totalDurationSec: Math.round(dur * 10) / 10,
        sizeBytes: st.size,
      };
    } finally {
      await fs.rm(listPath, { force: true }).catch(() => {});
    }
  });
}
