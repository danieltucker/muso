import type { GenParams } from '../types';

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
