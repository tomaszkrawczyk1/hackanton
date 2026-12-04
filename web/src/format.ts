export function formatPLN(grosze: number): string {
  const zl = grosze / 100;
  return zl.toLocaleString('pl-PL', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }) + ' zł';
}

export function formatFloatPLN(zl: number): string {
  return zl.toLocaleString('pl-PL', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }) + ' zł';
}

/**
 * Difference in calendar days between dateA (YYYY-MM-DD) and dateB (YYYY-MM-DD).
 * Returns positive if dateA is after dateB.
 */
export function daysDiff(targetDate: string, today: string): number | null {
  if (!targetDate || !today) return null;
  const a = parseYMD(targetDate);
  const b = parseYMD(today);
  if (!a || !b) return null;
  return Math.round((a.getTime() - b.getTime()) / 86_400_000);
}

export function parseYMD(ymd: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return null;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

export function formatShortDate(ymd: string): string {
  const d = parseYMD(ymd);
  if (!d) return ymd;
  const day = d.getUTCDate();
  const months = ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze', 'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'];
  return `${day} ${months[d.getUTCMonth()]}`;
}

export function formatExpiryLabel(effective: string, today: string, estimated: number): string {
  if (!effective) return 'Bez terminu';
  const diff = daysDiff(effective, today);
  const prefix = estimated ? '~' : '';
  if (diff === null) return prefix + effective;
  if (diff < -1) return `${prefix}${Math.abs(diff)} dni po terminie`;
  if (diff === -1) return `${prefix}wczoraj`;
  if (diff === 0) return `${prefix}dziś`;
  if (diff === 1) return `${prefix}jutro`;
  if (diff <= 6) return `${prefix}za ${diff} dni`;
  return `${prefix}${formatShortDate(effective)}`;
}

export function formatTimeFromUnix(unixSec: number): string {
  if (!unixSec) return '';
  const d = new Date(unixSec * 1000);
  return d.toLocaleTimeString('pl-PL', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Warsaw',
  });
}

export function formatDateTimeShort(unixSec: number): string {
  if (!unixSec) return '';
  const d = new Date(unixSec * 1000);
  return d.toLocaleString('pl-PL', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Warsaw',
  });
}

export function formatRelativeTime(unixSec: number): string {
  if (!unixSec) return '';
  const diffMin = Math.round((Date.now() / 1000 - unixSec) / 60);
  if (diffMin < 1) return 'przed chwilą';
  if (diffMin < 60) return `${diffMin} min temu`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24) return `${diffH} godz. temu`;
  const diffD = Math.round(diffH / 24);
  return `${diffD} dni temu`;
}

export function toLocalDateString(d: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Warsaw',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${day}`;
}

export function userInitial(name: string): string {
  const clean = name.trim();
  return clean ? clean[0].toUpperCase() : '?';
}

/**
 * Resize an image File to max 1800px on longest side and encode as image/jpeg (< 6MB).
 */
export async function resizeReceiptImage(file: File, maxDim = 1800): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    let { width, height } = bitmap;
    if (width > maxDim || height > maxDim) {
      if (width >= height) {
        height = Math.round((height * maxDim) / width);
        width = maxDim;
      } else {
        width = Math.round((width * maxDim) / height);
        height = maxDim;
      }
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Brak obsługi canvas w przeglądarce.');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);

    let quality = 0.86;
    while (quality >= 0.4) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', quality)
      );
      if (blob && blob.size <= 5_500_000) return blob;
      quality -= 0.15;
    }
    const fallback = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.4)
    );
    if (!fallback) throw new Error('Nie udało się przygotować zdjęcia.');
    return fallback;
  } finally {
    bitmap.close();
  }
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}
