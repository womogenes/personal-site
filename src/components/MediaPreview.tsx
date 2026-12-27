import { useEffect, useState } from 'react';
import { cn } from 'cn';
import { Skeleton } from '@/components/ui/skeleton';
import { displayName, isVideo, type MediaObject } from '@lib/media';

export function MediaPreview({ item }: { item: MediaObject }) {
  const video = isVideo(item.key);
  const poster = video ? item.thumbnailUrl : undefined;
  const [loading, setLoading] = useState(!video || Boolean(poster));
  const [error, setError] = useState(false);
  const name = displayName(item.key);

  useEffect(() => {
    if (!poster) return;
    const image = new Image();
    image.onload = image.onerror = () => setLoading(false);
    image.src = poster;
    return () => {
      image.onload = image.onerror = null;
    };
  }, [poster]);

  const mediaClass = cn(
    'absolute inset-0 m-auto max-h-full max-w-full rounded-lg object-contain',
    loading && 'invisible',
  );

  function fail() {
    setLoading(false);
    setError(true);
  }

  return (
    <div className="relative h-[min(62dvh,calc(100dvh-12rem))] min-h-24 w-full shrink-0">
      {loading && (
        <>
          <span role="status" className="sr-only">
            Loading preview…
          </span>
          <Skeleton
            aria-hidden="true"
            className="absolute inset-0 rounded-lg motion-reduce:animate-none"
          />
        </>
      )}
      {error ? (
        <p
          role="alert"
          className="text-muted-foreground grid h-full place-items-center text-sm"
        >
          Could not load preview.
        </p>
      ) : video ? (
        <video
          className={mediaClass}
          src={item.url}
          poster={loading ? undefined : poster}
          controls
          playsInline
          preload="none"
          aria-label={name}
          onError={fail}
        />
      ) : (
        <img
          className={mediaClass}
          src={item.url}
          alt={name}
          onLoad={() => setLoading(false)}
          onError={fail}
        />
      )}
    </div>
  );
}
