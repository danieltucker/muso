// Minimal image header parsing (PNG / JPEG / WebP) — no dependencies.
// Used to record real pixel dimensions of generated files so the library can
// derive resolution and aspect ratio even when generation used "auto".

export function parseDimensions(buf, mime) {
  try {
    if (!Buffer.isBuffer(buf) || buf.length < 8) return null;
    if (mime === 'image/png') return parsePng(buf);
    if (mime === 'image/jpeg') return parseJpeg(buf);
    if (mime === 'image/webp') return parseWebp(buf);
  } catch {
    // fall through
  }
  return null;
}

function parsePng(buf) {
  if (buf.length < 24) return null;
  if (buf.readUInt32BE(0) !== 0x89504e47) return null;
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

function parseJpeg(buf) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i < buf.length - 9) {
    if (buf[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = buf[i + 1];
    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15 (exclude DHT/CUI/experimental)
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc
    ) {
      const height = buf.readUInt16BE(i + 5);
      const width = buf.readUInt16BE(i + 7);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    const length = buf.readUInt16BE(i + 2);
    if (length < 2) return null;
    i += 2 + length;
  }
  return null;
}

function parseWebp(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null;
  let i = 12;
  while (i + 8 <= buf.length) {
    const fourcc = buf.toString('ascii', i, i + 4);
    const size = buf.readUInt32LE(i + 4);
    if (fourcc === 'VP8X') {
      // Extended format: canvas width-1 / height-1 as 24-bit LE at +12 / +15
      const width = buf.readUIntLE(i + 12, 3) + 1;
      const height = buf.readUIntLE(i + 15, 3) + 1;
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (fourcc === 'VP8L') {
      // Lossless: 0x2F signature, then 14-bit width-1, 14-bit height-1
      if (buf[i + 8] !== 0x2f) return null;
      const v = buf.readUIntLE(i + 8, 4);
      const width = ((v >> 8) & 0x3fff) + 1;
      const height = ((v >> 22) & 0x3fff) + 1;
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (fourcc === 'VP8 ') {
      // Lossy: 3-byte frame tag, 3-byte sync code 9D 01 2A, then 14-bit dims
      if (
        buf[i + 11] === 0x9d &&
        buf[i + 12] === 0x01 &&
        buf[i + 13] === 0x2a
      ) {
        const width = buf.readUInt16LE(i + 14) & 0x3fff;
        const height = buf.readUInt16LE(i + 16) & 0x3fff;
        return width > 0 && height > 0 ? { width, height } : null;
      }
      return null;
    }
    i += 8 + size + (size % 2);
  }
  return null;
}
