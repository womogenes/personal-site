import { isHeic, isVideo, maxPreviewSize, previewTypes } from './media';

type Preview = { image?: Blob; converted?: Blob; duration?: number };
let queue: Promise<unknown> = Promise.resolve();

export function prepareMediaPreview(file: File) {
  const preview = queue.then(() => makePreview(file));
  queue = preview.catch(() => {});
  return preview;
}

function waitForMedia(
  element: HTMLElement,
  event: string,
  signal: AbortSignal,
) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    function finish(error?: Error) {
      listeners.abort();
      if (error) reject(error);
      else resolve();
    }
    element.addEventListener(event, () => finish(), options);
    element.addEventListener(
      'error',
      () => finish(new Error('Cannot decode file.')),
      options,
    );
    signal.addEventListener('abort', () => finish(signal.reason), options);
  });
}

async function makePreview(file: File): Promise<Preview> {
  const url = URL.createObjectURL(file);
  const result: Preview = {};
  const signal = AbortSignal.timeout(8000);
  let video: HTMLVideoElement | undefined;
  let bitmap: ImageBitmap | undefined;
  try {
    let source: HTMLImageElement | HTMLVideoElement | ImageBitmap;
    let width: number;
    let height: number;
    if (isVideo(file.name)) {
      video = document.createElement('video');
      video.preload = 'auto';
      video.muted = true;
      video.playsInline = true;
      const metadata = waitForMedia(video, 'loadedmetadata', signal);
      video.src = url;
      await metadata;
      if (Number.isFinite(video.duration) && video.duration >= 0) {
        result.duration = video.duration;
      }
      if (result.duration) {
        const seek = waitForMedia(video, 'seeked', signal);
        video.currentTime = Math.min(0.5, result.duration / 10);
        await seek;
      } else if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
        await waitForMedia(video, 'loadeddata', signal);
      }
      source = video;
      width = video.videoWidth;
      height = video.videoHeight;
    } else if (isHeic(file.name)) {
      try {
        bitmap = await createImageBitmap(file);
      } catch {
        const { heicTo } = await import('heic-to');
        bitmap = await heicTo({ blob: file, type: 'bitmap' });
      }
      source = bitmap;
      width = bitmap.width;
      height = bitmap.height;
    } else {
      const image = new Image();
      const loaded = waitForMedia(image, 'load', signal);
      image.src = url;
      await loaded;
      source = image;
      width = image.naturalWidth;
      height = image.naturalHeight;
    }
    if (!width || !height) return result;
    const canvas = document.createElement('canvas');
    function draw(maxEdge: number) {
      const scale = Math.min(1, maxEdge / Math.max(width, height));
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Canvas unavailable.');
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
    }
    function encode(type: string, quality: number) {
      return new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, type, quality),
      );
    }
    if (bitmap) {
      draw(2560);
      const jpeg = await encode('image/jpeg', 0.88);
      if (!jpeg) throw new Error('JPEG encoding failed.');
      result.converted = jpeg;
    }
    draw(640);
    for (const type of Object.values(previewTypes)) {
      const image = await encode(type, 0.78);
      if (image?.type === type && image.size <= maxPreviewSize) {
        result.image = image;
        break;
      }
    }
  } catch {
    if (isHeic(file.name) && !result.converted)
      throw new Error('Could not convert this HEIC photo to JPEG.');
  } finally {
    bitmap?.close();
    if (video) {
      video.removeAttribute('src');
      video.load();
    }
    URL.revokeObjectURL(url);
  }
  return result;
}
