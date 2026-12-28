export const mediaTypes = {
  avif: 'image/avif',
  gif: 'image/gif',
  heic: 'image/heic',
  heif: 'image/heif',
  jpeg: 'image/jpeg',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  mp4: 'video/mp4',
  jpg: 'image/jpeg',
  png: 'image/png',
  webm: 'video/webm',
  webp: 'image/webp',
} as const;

export function isHeic(name: string) {
  return /\.hei[cf]$/i.test(name);
}

export function uploadName(name: string) {
  return name.replace(/\.hei[cf]$/i, '.jpg');
}

export function isVideo(name: string) {
  return mediaType(name)?.startsWith('video/') ?? false;
}

export function maxUploadSize(name: string) {
  return isVideo(name) ? 1024 ** 3 : 100 * 1024 ** 2;
}
export const projectRoot = 'projects/v1/';
const previewProject = '.previews';
export const previewRoot = `${projectRoot}${previewProject}/`;
export const maxPreviewSize = 256 * 1024;
export const previewTypes = { webp: 'image/webp', jpg: 'image/jpeg' } as const;
export type PreviewFormat = keyof typeof previewTypes;

export function previewFormat(value: unknown): value is PreviewFormat {
  return value === 'webp' || value === 'jpg';
}

export function mediaType(name: string) {
  const dot = name.lastIndexOf('.');
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : undefined;
  return extension && Object.hasOwn(mediaTypes, extension)
    ? mediaTypes[extension as keyof typeof mediaTypes]
    : undefined;
}

export function validProject(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    new TextEncoder().encode(value).length <= 800 &&
    value !== '.' &&
    value !== '..' &&
    !/[\/\\\u0000-\u001f\u007f]/.test(value)
  );
}

export function validProjectPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    new TextEncoder().encode(value).length <= 880 &&
    value.split('/')[0] !== previewProject &&
    value.split('/').every(validProject)
  );
}

export function displayName(key: string) {
  return (key.split('/').pop() ?? key).replace(
    /--[0-9a-f]{16}(?=\.[^.]+$)/,
    '',
  );
}

export type MediaObject = {
  key: string;
  url: string;
  publicUrl?: string;
  size: number;
  modified: string;
  thumbnailUrl?: string;
  revision?: string;
  duration?: number;
};

export function projectFor(key: string) {
  return key.slice(projectRoot.length, key.lastIndexOf('/'));
}

export type LibraryPage = { objects: MediaObject[]; cursor?: string };

const sizeFormat = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 1,
});
const uploadSizeFormat = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

function unitsFor(bytes: number) {
  if (bytes < 1024) return { unit: 'B', divisor: 1 };
  if (bytes < 1024 ** 2) return { unit: 'KB', divisor: 1024 };
  return { unit: 'MB', divisor: 1024 ** 2 };
}

export function fileSize(bytes: number) {
  const { unit, divisor } = unitsFor(bytes);
  return `${sizeFormat.format(bytes / divisor)} ${unit}`;
}

export function uploadSize(loaded: number, total: number) {
  const { unit, divisor } = unitsFor(total);
  const format = divisor === 1 ? sizeFormat : uploadSizeFormat;
  return `${format.format(loaded / divisor)} / ${format.format(total / divisor)} ${unit}`;
}

export function durationText(duration: number) {
  const seconds = Math.floor(duration);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const remainder = String(seconds % 60).padStart(2, '0');
  return hours
    ? `${hours}:${String(minutes).padStart(2, '0')}:${remainder}`
    : `${minutes}:${remainder}`;
}
