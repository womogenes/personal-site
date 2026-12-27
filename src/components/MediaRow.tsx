import { useEffect, useState, type ReactNode } from 'react';
import { ImageIcon, PlayIcon } from '@phosphor-icons/react';
import { cn } from 'cn';
import { isVideo } from '@lib/media';

export const mediaRowClass =
  'flex min-w-0 items-center gap-3 border border-transparent px-2 py-2 max-sm:gap-2 max-sm:py-1.5';

export function MediaThumbnail({
  name,
  source,
  className,
  compact = false,
}: {
  name: string;
  source?: string | Blob;
  className: string;
  compact?: boolean;
}) {
  const [localUrl, setLocalUrl] = useState<string>();
  useEffect(() => {
    if (!(source instanceof Blob)) return;
    const url = URL.createObjectURL(source);
    setLocalUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [source]);
  const url = typeof source === 'string' ? source : source && localUrl;

  return (
    <span
      className={cn(
        'bg-muted grid place-items-center overflow-hidden',
        className,
      )}
    >
      {url && (
        <img
          key={url}
          className="bg-muted absolute inset-0 z-1 size-full object-cover"
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          onError={(event) => (event.currentTarget.style.visibility = 'hidden')}
        />
      )}
      {isVideo(name) ? (
        <PlayIcon
          weight="fill"
          className={cn(
            'z-10 rounded-full bg-neutral-600/90 text-white',
            compact ? 'size-5 p-1' : 'size-10 p-2.5',
          )}
          aria-hidden="true"
        />
      ) : (
        <ImageIcon
          className="text-muted-foreground size-4"
          aria-hidden="true"
        />
      )}
    </span>
  );
}

export function MediaRowContent({
  name,
  detail,
  source,
  progress,
  error,
}: {
  name: string;
  detail: string;
  source?: string | Blob;
  progress?: ReactNode;
  error?: boolean;
}) {
  const Text = progress ? 'div' : 'span';
  return (
    <>
      <MediaThumbnail
        compact
        name={name}
        source={source}
        className="relative aspect-4/3 w-11 shrink-0 rounded-md max-sm:w-10"
      />
      <Text className="grid min-w-0 flex-1 gap-0.5 text-left">
        <span className="truncate text-base/5 font-medium" title={name}>
          {name}
        </span>
        <Text
          className={cn(
            'flex min-w-0 items-center gap-2 text-xs/4 font-normal tabular-nums',
            error ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          <span
            className={cn(error ? 'break-words whitespace-normal' : 'shrink-0')}
          >
            {detail}
          </span>
          {progress}
        </Text>
      </Text>
    </>
  );
}
