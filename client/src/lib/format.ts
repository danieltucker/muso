import type { GenParams, HistoryEntry } from '../types';

const COMMON_RATIOS: [string, number][] = [
  ['1:1', 1],
  ['4:3', 4 / 3],
  ['3:4', 3 / 4],
  ['3:2', 3 / 2],
  ['2:3', 2 / 3],
  ['16:9', 16 / 9],
  ['9:16', 9 / 16],
  ['21:9', 21 / 9],
  ['5:4', 5 / 4],
  ['4:5', 4 / 5],
  ['2:1', 2],
  ['1:2', 1 / 2],
  ['4:1', 4],
  ['1:4', 1 / 4],
  ['8:1', 8],
  ['1:8', 1 / 8],
];

/** Device presets group the aspect vocabulary the way people think about
    hardware: portrait phones, cinematic/wide desktops, standard desktops. */
export type DeviceKind = 'phone' | 'wide' | 'narrow';

export const DEVICE_ASPECTS: Record<DeviceKind, string[]> = {
  phone: ['3:4', '2:3', '9:16', '4:5', '1:2', '1:4', '1:8'],
  wide: ['16:9', '21:9', '2:1', '4:1', '8:1'],
  narrow: ['1:1', '4:3', '3:2', '5:4'],
};

/** Which device family a derived aspect ratio belongs to (null = unknown). */
export function deviceOf(aspect: string): DeviceKind | null {
  for (const kind of ['phone', 'wide', 'narrow'] as DeviceKind[]) {
    if (DEVICE_ASPECTS[kind].includes(aspect)) return kind;
  }
  return null;
}

/** Which device buttons a derived aspect qualifies for. Narrow screens still
    shoot wide frames, so a wide aspect qualifies for the Narrow filter too —
    but a narrow aspect never qualifies for Wide, and vice versa. */
export function deviceCoverage(kind: DeviceKind | null): DeviceKind[] {
  if (!kind) return [];
  return kind === 'wide' ? ['wide', 'narrow'] : [kind];
}

/** True when an aspect's device family qualifies for the selected button. */
export function deviceMatches(kind: DeviceKind | null, device: DeviceKind): boolean {
  return deviceCoverage(kind).includes(device);
}

/** Bucket a pixel edge into a resolution tier. */
export function bucketResolution(longEdge: number): string {
  if (longEdge <= 1536) return '1K';
  if (longEdge <= 3072) return '2K';
  if (longEdge <= 6144) return '4K';
  return '8K';
}

/** Match w:h against common aspect ratios within 5% tolerance. */
export function closestAspect(width: number, height: number): string {
  if (!width || !height) return '';
  const ratio = width / height;
  let best = '';
  let bestDiff = Infinity;
  for (const [name, value] of COMMON_RATIOS) {
    const diff = Math.abs(ratio - value) / value;
    if (diff < bestDiff) {
      bestDiff = diff;
      best = name;
    }
  }
  return bestDiff <= 0.05 ? best : '';
}

/**
 * Derive filterable metadata from the actual stored file (dimensions + mime),
 * falling back to the requested params for older entries without dimensions.
 */
export function deriveMeta(entry: HistoryEntry): { resolution: string; aspect: string; format: string } {
  const file = entry.images?.[0];
  let format = '';
  if (file?.mime) format = file.mime.replace('image/', '');
  else if (entry.params?.outputFormat && entry.params.outputFormat !== 'auto') {
    format = entry.params.outputFormat.replace('image/', '');
  }

  let resolution = '';
  let aspect = '';
  if (file?.width && file?.height) {
    resolution = bucketResolution(Math.max(file.width, file.height));
    aspect = closestAspect(file.width, file.height);
  }
  if (!resolution && entry.params?.resolution && entry.params.resolution !== 'auto') {
    resolution = entry.params.resolution;
  }
  if (!aspect && entry.params?.aspectRatio && entry.params.aspectRatio !== 'auto') {
    aspect = entry.params.aspectRatio;
  }
  return { resolution, aspect, format };
}

export function formatWhen(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function paramSummary(params: GenParams | undefined): string {
  if (!params) return '';
  const bits: string[] = [];
  if (params.aspectRatio && params.aspectRatio !== 'auto') bits.push(params.aspectRatio);
  if (params.resolution && params.resolution !== 'auto') bits.push(params.resolution);
  if (params.quality && params.quality !== 'auto') bits.push(params.quality);
  if (params.outputFormat && params.outputFormat !== 'auto') bits.push(params.outputFormat.toUpperCase());
  if (params.background && params.background !== 'auto') bits.push(params.background);
  if (params.n > 1) bits.push(`${params.n} images`);
  return bits.join(' · ');
}

export function shortModel(model: string): string {
  return model.includes('/') ? model.split('/')[1] : model;
}
