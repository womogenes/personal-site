import { isVideo, maxPreviewSize, previewTypes } from './media';

type Preview = { image?: Blob; duration?: number };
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
  try {
    let source: HTMLImageElement | HTMLVideoElement;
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
    const scale = Math.min(1, 640 / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) return result;
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    for (const type of Object.values(previewTypes)) {
      const image = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, type, 0.78),
      );
      if (image?.type === type && image.size <= maxPreviewSize) {
        result.image = image;
        break;
      }
    }
  } catch {
    // An unsupported codec or failed frame capture should still allow the source upload.
  } finally {
    if (video) {
      video.removeAttribute('src');
      video.load();
    }
    URL.revokeObjectURL(url);
  }
  return result;
}
