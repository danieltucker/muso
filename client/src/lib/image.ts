import type { SourceImage } from '../types';

const MAX_DIMENSION = 2048;
const PASS_THROUGH_BYTES = 3_000_000;

export const MAX_REFERENCE_IMAGES = 14;

/**
 * RFC-4122 v4 UUID. crypto.randomUUID only exists in secure contexts
 * (HTTPS or localhost), so phones on a plain-HTTP LAN would throw on it;
 * getRandomValues exists everywhere, so fall back to it.
 */
export function uuid(): string {
  const c = globalThis.crypto;
  if (typeof c?.randomUUID === 'function') return c.randomUUID();
  const bytes = c.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant 10xx
  const h = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** The image files carried by a paste event (text pastes yield an empty list). */
export function pastedImages(e: ClipboardEvent): File[] {
  const out: File[] = [];
  for (const item of e.clipboardData?.items ?? []) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) out.push(file);
    }
  }
  return out;
}

/** Derive a prompt-mention token from a file name (e.g. "NDS-412.jpg" → "NDS-412"). */
export function uniqueToken(fileName: string, taken: string[]): string {
  const base =
    fileName
      .replace(/\.[^.]+$/, '')
      .replace(/[^A-Za-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'image';
  const set = new Set(taken);
  let token = base;
  let i = 2;
  while (set.has(token)) token = `${base}-${i++}`;
  return token;
}

function splitDataUrl(dataUrl: string): { mime: string; data: string } {
  const [header, data] = dataUrl.split(',');
  const mime = header.match(/^data:([^;]+)/)?.[1] || 'image/png';
  return { mime, data };
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error || new Error('Could not read file'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image'));
    img.src = src;
  });
}

/**
 * Ensure a SourceImage carries its base64 data — rehydrated references come
 * from the server with data: '' and are fetched on demand (e.g. at generation).
 */
export async function ensureImageData(img: SourceImage): Promise<SourceImage> {
  if (img.data) return img;
  const res = await fetch(img.url);
  if (!res.ok) throw new Error(`Could not fetch reference image ${img.name}`);
  const blob = await res.blob();
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      resolve(result.includes(',') ? result.split(',')[1] : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Could not read image'));
    reader.readAsDataURL(blob);
  });
  return { ...img, data };
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error || new Error('Could not read image'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Shrink a File/Blob to a JPEG data URL without any fetch: the app's CSP
 * (connect-src 'self') blocks fetch() on blob: URLs, so object-URL round
 * trips would fail — read the bytes directly instead.
 */
export async function shrinkFileToDataUrl(file: File | Blob, maxDim = 768): Promise<string> {
  const dataUrl = await blobToDataUrl(file);
  const img = await loadImage(dataUrl);
  if (file.size < 400_000 && Math.max(img.width, img.height) <= maxDim) return dataUrl;
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is unavailable in this browser');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.85);
}

/**
 * Fetch an image URL and return a downscaled JPEG data URL — used to send a
 * small preview of a generation to the tagging model without huge payloads.
 */
export async function shrinkToDataUrl(url: string, maxDim = 768): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error('Could not fetch the image');
  return shrinkFileToDataUrl(await res.blob(), maxDim);
}

/**
 * Read an uploaded file into a SourceImage. Large images (typical phone
 * photos) are downscaled in the browser so API requests stay manageable.
 */
export async function processImageFile(file: File, taken: string[] = []): Promise<SourceImage> {
  const dataUrl = await readAsDataUrl(file);
  const { mime, data } = splitDataUrl(dataUrl);
  const token = uniqueToken(file.name, taken);

  if (file.size <= PASS_THROUGH_BYTES) {
    return { id: uuid(), name: file.name, token, mime, data, url: dataUrl };
  }

  const img = await loadImage(dataUrl);
  const scale = Math.min(1, MAX_DIMENSION / Math.max(img.width, img.height));
  if (scale >= 1) {
    return { id: uuid(), name: file.name, token, mime, data, url: dataUrl };
  }

  const width = Math.round(img.width * scale);
  const height = Math.round(img.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is unavailable in this browser');
  ctx.drawImage(img, 0, 0, width, height);

  const outMime = mime === 'image/png' ? 'image/png' : 'image/jpeg';
  const outUrl = canvas.toDataURL(outMime, 0.92);
  const out = splitDataUrl(outUrl);
  return { id: uuid(), name: file.name, token, mime: out.mime, data: out.data, url: outUrl };
}
