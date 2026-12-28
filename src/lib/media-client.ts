import {
  maxUploadSize,
  mediaType,
  mediaTypes,
  previewTypes,
  uploadName,
  type MediaObject,
} from './media';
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

export async function fileFromUrl(value: string, signal: AbortSignal) {
  const url = URL.parse(value);
  if (url?.protocol !== 'https:' || url.username || url.password)
    throw new Error('Enter a direct HTTPS link to an image or video.');

  let response: Response;
  try {
    response = await fetch(url, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal,
    });
  } catch {
    throw new Error(
      'Could not download this link. Check the URL or choose a local file.',
    );
  }
  if (!response.ok || !response.body)
    throw new Error('This link is unavailable or expired. Try a fresh link.');

  const type = response.headers
    .get('content-type')
    ?.split(';')[0]
    .trim()
    .toLowerCase();
  let name = url.pathname.split('/').pop() || 'media';
  try {
    name = decodeURIComponent(name);
  } catch {
    // A literal percent sign can still be part of a valid filename.
  }
  if (type && type !== 'application/octet-stream' && mediaType(name) !== type) {
    const extension = Object.entries(mediaTypes).find(
      ([, mime]) => mime === type,
    )?.[0];
    if (!extension) {
      await response.body.cancel();
      throw new Error(
        'This link does not point to a supported image or video.',
      );
    }
    name = name.replace(/\.[^.]+$/, '') + '.' + extension;
  }
  const contentType = mediaType(name);
  if (!contentType) {
    await response.body.cancel();
    throw new Error('Unknown file type. Choose a direct image or video link.');
  }
  const limit = maxUploadSize(name);
  const tooLarge = new Error(
    'Images can be up to 100 MiB and videos up to 1 GiB.',
  );
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body.cancel();
    throw tooLarge;
  }
  const chunks: BlobPart[] = [];
  let size = 0;
  const reader = response.body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw tooLarge;
    }
    chunks.push(value);
  }
  if (!size) throw new Error('The linked file is empty.');
  return new File(chunks, name, { type: contentType });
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
  const { image, converted, duration } = await prepareMediaPreview(file);
  const source = converted ?? file;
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
      name: uploadName(file.name),
      size: source.size,
      id,
      preview,
      duration,
    });
  if (image && previewUploadUrl)
    await putMedia(previewUploadUrl, image.type, image);
  await putMedia(uploadUrl, contentType, source, (loaded) =>
    onProgress(Math.round((loaded / source.size) * file.size)),
  );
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
