// Client-side image helpers for the chat's attachments.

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

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error || new Error('Could not read file'));
    reader.readAsDataURL(blob);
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
 * small preview (e.g. a generation) to the assistant or as a generation
 * reference without huge payloads.
 */
export async function shrinkToDataUrl(url: string, maxDim = 768): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error('Could not fetch the image');
  return shrinkFileToDataUrl(await res.blob(), maxDim);
}
