import { useEffect, useState, type ReactNode } from 'react';
import { ImageIcon, PlayIcon } from '@phosphor-icons/react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { durationText, isVideo } from '@lib/media';

export const mediaRowClass =
  'flex min-w-0 items-center gap-3 border border-transparent px-2 py-2 max-sm:gap-2 max-sm:py-1.5';

export function VideoOverlay({
  name,
  duration,
  onPlay,
}: {
  name: string;
  duration?: number;
  onPlay?: () => void;
}) {
  const icon = <PlayIcon weight="fill" className="size-4" aria-hidden="true" />;
  return (
    <span className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-center justify-between bg-linear-to-t from-black/50 to-transparent p-1 pt-3 text-white">
      {onPlay ? (
        <Button
          size="icon-sm"
          variant="ghost"
          className="pointer-events-auto"
          aria-label={'Play ' + name}
          onClick={onPlay}
        >
          {icon}
        </Button>
      ) : (
        <span className="grid size-7 place-items-center">{icon}</span>
      )}
      {duration !== undefined && (
        <span className="pr-1 text-xs font-medium tabular-nums">
          {durationText(duration)}
        </span>
      )}
    </span>
  );
}

export function MediaThumbnail({
  name,
  source,
  className,
  compact = false,
  duration,
}: {
  name: string;
  source?: string | Blob;
  className: string;
  compact?: boolean;
  duration?: number;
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
        compact ? (
          <PlayIcon
            weight="fill"
            className="z-10 size-5 rounded-full bg-neutral-600/90 p-1 text-white"
            aria-hidden="true"
          />
        ) : (
          <VideoOverlay name={name} duration={duration} />
        )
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
