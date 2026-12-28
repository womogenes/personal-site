import { previewTypes, type MediaObject } from './media';
import { prepareMediaPreview } from './media-preview';

export function mediaRequest<T>(
  params: Record<string, string> = {},
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const query = new URLSearchParams(params).toString();
  return request(
    '/api/admin/media' + (query ? '?' + query : ''),
    method,
    body,
    signal,
  );
}

export async function createFolder(name: string, parent = '') {
  const { project } = await mediaRequest<{ project: string }>({}, 'POST', {
    action: 'create',
    parent,
    name,
  });
  return project;
}

export function passkeyRequest<T>(action: string, fields = {}): Promise<T> {
  return request('/api/admin/passkey', 'POST', { action, ...fields });
}

export async function request<T>(
  url: string,
  method: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(url, {
    method,
    signal,
    ...(body
      ? {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : {}),
  });
  if (response.ok) return response.json();
  const result = await response.json().catch(() => null);
  throw new Error(result?.error || `Request failed (${response.status}).`);
}

export async function uploadMedia(
  file: File,
  project: string,
  id: string,
  {
    onProgress,
    onPreview,
  }: {
    onProgress: (bytes: number) => void;
    onPreview: (image?: Blob) => void;
  },
) {
  const { image, duration } = await prepareMediaPreview(file);
  onPreview(image);
  const preview = image && {
    format: image.type === previewTypes.webp ? 'webp' : 'jpg',
    size: image.size,
  };
  const { uploadUrl, previewUploadUrl, contentType, object } =
    await mediaRequest<{
      uploadUrl: string;
      previewUploadUrl?: string;
      contentType: string;
      object: MediaObject;
    }>({}, 'POST', {
      action: 'sign',
      project,
      name: file.name,
      size: file.size,
      id,
      preview,
      duration,
    });
  if (image && previewUploadUrl)
    await putMedia(previewUploadUrl, image.type, image);
  await putMedia(uploadUrl, contentType, file, onProgress);
  return object;
}

function putMedia(
  url: string,
  contentType: string,
  file: Blob,
  progress?: (value: number) => void,
) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.timeout = 60 * 60 * 1000;
    xhr.setRequestHeader('Content-Type', contentType);
    if (progress) {
      xhr.upload.onprogress = ({ loaded }) =>
        progress(Math.min(loaded, file.size));
    }
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(
            new Error('Backblaze rejected this upload (' + xhr.status + ').'),
          );
    xhr.onerror = () =>
      reject(
        new Error('The upload was interrupted or blocked by Backblaze CORS.'),
      );
    xhr.ontimeout = () => reject(new Error('The upload timed out.'));
    xhr.send(file);
  });
}

export function errorMessage(error: unknown) {
  if (error instanceof Error && error.name === 'NotAllowedError')
    return 'The passkey prompt was dismissed.';
  return error instanceof Error
    ? error.message
    : 'Something went wrong. Try again.';
}
