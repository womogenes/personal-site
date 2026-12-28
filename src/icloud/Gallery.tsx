import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ArrowLeftIcon,
  CheckIcon,
  CircleNotchIcon,
  WarningCircleIcon,
  PlusIcon,
  PlayIcon,
} from '@phosphor-icons/react';
import { cn } from 'cn';
import { MediaThumbnail } from '@/components/MediaRow';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectSeparator,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  createFolder,
  mediaRequest,
  request as adminRequest,
} from '@lib/media-client';
import { durationText, isVideo, uploadSize } from '@lib/media';
import type { Photo } from './bridge';
import type { Job } from './queue';

const api = '/api/admin/icloud';
const pageSize = 48;
const positionKey = 'icloud-gallery-position';
const monthFormat = new Intl.DateTimeFormat('en-US', {
  month: 'long',
  year: 'numeric',
});
type Item = Photo & { rank: number; thumbnail: boolean };
type Page = { items: Item[]; rank: number };
type Position = { rank: number; y: number };

async function fetchPage(rank: number): Promise<Page> {
  return { ...(await request<Page>('page', { rank })), rank };
}

function indexPages(
  pages: Page[],
  total: number | undefined,
  previous: Map<number, number>,
) {
  const seen = new Set<string>();
  const ordered = [...pages]
    .sort((a, b) => a.rank - b.rank)
    .map((page) => ({
      rank: page.rank,
      items: page.items.filter((item) => {
        if (seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      }),
    }));
  const lengths = new Map(previous);
  if (total !== undefined) {
    for (const page of ordered) {
      const skipped = Math.min(pageSize, total - page.rank) - page.items.length;
      if (skipped > 0) lengths.set(page.rank, skipped);
      else lengths.delete(page.rank);
    }
  }
  while (lengths.size > 256) lengths.delete(lengths.keys().next().value!);
  const corrections = [...lengths].sort(([a], [b]) => a - b);
  const count =
    total === undefined
      ? undefined
      : total - corrections.reduce((sum, [, gap]) => sum + gap, 0);
  function pageFor(slot: number) {
    for (const [rank, gap] of corrections) {
      if (slot >= rank + pageSize - gap) slot += gap;
    }
    return Math.floor(slot / pageSize) * pageSize;
  }
  const byRank = new Map<number, Item>();
  for (const page of ordered) {
    let start = page.rank;
    for (const [rank, gap] of corrections) if (rank < page.rank) start -= gap;
    page.items.forEach((item, index) => byRank.set(start + index, item));
  }
  return { byRank, count, pageFor, lengths };
}

// The scroll surface represents the entire library. Only rows around the
// viewport have DOM nodes, and unloaded slots reserve the same space.
function useLibrary(refresh: number, onError: (message: string) => void) {
  const scroll = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState<Page[]>([]);
  const [total, setCount] = useState<number>();
  // Store compact page lengths, never a library-wide set of photo IDs.
  const [initial] = useState<(Position & { gaps?: [number, number][] }) | null>(
    () => JSON.parse(sessionStorage.getItem(positionKey) ?? 'null'),
  );
  const gaps = useRef(new Map<number, number>(initial?.gaps));
  const { byRank, count, pageFor, lengths } = useMemo(
    () => indexPages(pages, total, gaps.current),
    [pages, total],
  );
  useLayoutEffect(() => {
    gaps.current = lengths;
  }, [lengths]);
  const [view, setView] = useState({ columns: 1, pitch: 1, first: 0, rows: 0 });
  const saved = useRef<Position | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true;
    request<number>('count')
      .then((total) => {
        if (current) setCount(total);
      })
      .catch((err) => {
        if (current) onError(err.message);
      });
    return () => {
      current = false;
    };
  }, [refresh, onError]);

  useLayoutEffect(() => {
    const pane = scroll.current!,
      list = grid.current!;
    let frame = 0;
    let saveTimer: number;
    let columns = 1,
      pitch = 1;
    function update() {
      frame = 0;
      const first = Math.max(0, Math.floor(pane.scrollTop / pitch));
      const rows = Math.ceil(
        (pane.clientHeight + (pane.scrollTop % pitch)) / pitch,
      );
      saved.current = { rank: first * columns, y: -pane.scrollTop % pitch };
      clearTimeout(saveTimer);
      saveTimer = window.setTimeout(save, 100);
      setView((old) =>
        old.first === first &&
        old.columns === columns &&
        old.pitch === pitch &&
        old.rows === rows
          ? old
          : { columns, pitch, first, rows },
      );
    }
    function measure() {
      const style = getComputedStyle(list);
      columns = style.gridTemplateColumns.split(' ').length;
      pitch = parseFloat(style.gridTemplateColumns) + parseFloat(style.rowGap);
      if (!pitch) return;
      const point = saved.current ?? initial;
      const total =
        count ?? Math.max(pageSize * 4, (point?.rank ?? 0) + pageSize * 2);
      list.parentElement!.style.height =
        Math.ceil(total / columns) * pitch + 'px';
      if (point)
        pane.scrollTop = Math.floor(point.rank / columns) * pitch - point.y;
      update();
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(update);
    }
    function save() {
      if (saved.current)
        sessionStorage.setItem(
          positionKey,
          JSON.stringify({ ...saved.current, gaps: [...gaps.current] }),
        );
    }
    const resize = new ResizeObserver(measure);
    resize.observe(pane);
    measure();
    pane.addEventListener('scroll', schedule, { passive: true });

    window.addEventListener('pagehide', save);
    return () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
      pane.removeEventListener('scroll', schedule);
      clearTimeout(saveTimer);
      window.removeEventListener('pagehide', save);
    };
  }, [count, initial]);

  const firstRank = view.first * view.columns;
  const endRank = Math.min(
    count ?? Infinity,
    firstRank + view.rows * view.columns,
  );
  const startPage = pageFor(firstRank);
  const endPage = pageFor(Math.max(0, endRank - 1));
  const loading = useRef(new Set<number>());
  const failed = useRef(new Set<number>());
  useEffect(() => {
    failed.current.clear();
    setRetry((n) => n + 1);
  }, [refresh]);
  useEffect(() => {
    if (!view.rows || count === 0) return;
    const visible: number[] = [];
    for (let rank = startPage; rank <= endPage; rank += pageSize)
      visible.push(rank);
    const missing = (rank: number) =>
      rank >= 0 &&
      rank < (total ?? Infinity) &&
      !failed.current.has(rank) &&
      !pages.some((page) => page.rank === rank);
    const needed = visible.filter(missing);
    const targets = needed.length
      ? needed
      : [endPage + pageSize, startPage - pageSize].filter(missing);
    if (!targets.length) return;
    let current = true;
    async function load(rank: number) {
      loading.current.add(rank);
      try {
        const page = await fetchPage(rank);
        setPages((old) =>
          [page, ...old].slice(0, Math.max(5, visible.length + 2)),
        );
      } catch (err) {
        if (current) {
          failed.current.add(rank);
          onError((err as Error).message);
        }
        setRetry((n) => n + 1);
      } finally {
        loading.current.delete(rank);
      }
    }
    const timer = setTimeout(
      () => {
        for (const rank of targets) {
          if (loading.current.size >= 3) break;
          if (!loading.current.has(rank)) void load(rank);
        }
      },
      needed.length ? 40 : 180,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [startPage, endPage, count, total, pages, view.rows, retry, onError]);

  // A prefetched page shouldn't trigger a B2 scan until it is on screen.
  const importKey = useMemo(
    () =>
      pages
        .filter((page) => page.rank >= startPage && page.rank <= endPage)
        .flatMap((page) => page.items.map((item) => item.id))
        .join('\n'),
    [pages, startPage, endPage],
  );
  const start = Math.max(0, view.first - 2) * view.columns;
  const end = Math.min(count ?? Infinity, endRank + view.columns * 2);
  const slots = Array.from(
    { length: Math.max(0, end - start) },
    (_, i) => start + i,
  );
  const date = byRank.get(firstRank)?.date;
  return {
    scroll,
    grid,
    pages,
    importKey,
    count,
    slots,
    byRank,
    firstRank,
    endRank,
    month: date ? monthFormat.format(date) : '',
    offset: Math.max(0, view.first - 2) * view.pitch,
  };
}
function request<T>(action: string, params: object = {}, signal?: AbortSignal) {
  return adminRequest<T>(api, 'POST', { action, ...params }, signal);
}

// Keep a small working set for immediate backscroll, independent of the disk cache.
const recent = new Map<string, Blob>();

function thumbnailUrl(id: string) {
  return api + '?thumbnail=' + encodeURIComponent(id);
}

const Thumbnail = memo(function Thumbnail({
  id,
  thumbnail,
  visible,
}: {
  id: string;
  thumbnail: boolean;
  visible: boolean;
}) {
  const [blob, setBlob] = useState(() => recent.get(id));
  const [missing, setMissing] = useState(!thumbnail);
  useEffect(() => {
    if (!visible || !thumbnail || blob) return;
    const controller = new AbortController();
    let timer: number;
    async function load(retry: boolean) {
      try {
        const response = await fetch(thumbnailUrl(id), {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(15000),
          ]),
        });
        if (!response.ok) throw new Error();
        const data = await response.blob();
        if (controller.signal.aborted) return;
        recent.set(id, data);
        if (recent.size > 128) recent.delete(recent.keys().next().value!);
        setBlob(data);
      } catch {
        if (controller.signal.aborted) return;
        if (retry) timer = window.setTimeout(() => void load(false), 400);
        else setMissing(true);
      }
    }
    setMissing(false);
    timer = window.setTimeout(() => void load(true), 40);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [id, visible, thumbnail, blob]);

  if (!blob && !missing) return <Skeleton className="absolute inset-0" />;
  return (
    <MediaThumbnail
      name=""
      source={blob}
      className="absolute inset-0 isolate"
    />
  );
});

export function Gallery() {
  const [projects, setProjects] = useState<string[]>([]);
  const [project, setProject] = useState('');
  const [newProject, setNewProject] = useState(false);
  const [creating, setCreating] = useState(false);
  const [projectError, setProjectError] = useState('');
  const [selected, setSelected] = useState(
    new Map<string, number | undefined>(),
  );
  const [playing, setPlaying] = useState<Item>();
  const [playbackError, setPlaybackError] = useState(false);
  const [imported, setImported] = useState(new Map<string, string[]>());
  const [jobs, setJobs] = useState<Job[]>([]);
  const [error, setError] = useState('');
  const [selecting, setSelecting] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [revision, setRevision] = useState(0);
  const anchor = useRef<number | undefined>(undefined);
  const {
    scroll,
    grid,
    pages,
    importKey,
    count,
    slots,
    byRank,
    firstRank,
    endRank,
    month,
    offset,
  } = useLibrary(refresh, setError);

  useEffect(() => {
    mediaRequest<string[]>()
      .then((names) => {
        setProjects(names);
        setProject((current) => current || names[0] || '');
      })
      .catch((err) => setError(err.message));
  }, [refresh]);

  useEffect(() => {
    if (!importKey) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const found = await request<[string, string[]][]>(
          'imported',
          { ids: importKey.split('\n') },
          signal,
        );
        if (!signal.aborted) setImported(new Map(found));
      } catch (err) {
        if (!signal.aborted) setError((err as Error).message);
      }
    }, 100);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [importKey, refresh, revision]);

  useEffect(() => {
    let stopped = false;
    let timer: number;
    let previous = new Set<string>();
    async function poll() {
      try {
        const next = await request<Job[]>('jobs');
        if (stopped) return;
        const completed = new Set(
          next
            .filter((job) => job.status === 'transferred')
            .map((job) => job.project + '\0' + job.id),
        );
        if ([...completed].some((key) => !previous.has(key)))
          setRevision((n) => n + 1);
        previous = completed;
        setJobs((old) => (!old.length && !next.length ? old : next));
        timer = window.setTimeout(
          poll,
          next.some((job) => job.status === 'transferring') ? 500 : 1500,
        );
      } catch {
        if (!stopped) timer = window.setTimeout(poll, 3000);
      }
    }
    const focus = () => setRefresh((n) => n + 1);
    window.addEventListener('focus', focus);
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener('focus', focus);
    };
  }, []);

  const status = new Map(
    jobs
      .filter((job) => job.project === project)
      .map((job) => [job.id, job.status]),
  );
  const available = (id: string) =>
    !imported.get(id)?.includes(project) &&
    (!status.has(id) || status.get(id) === 'failed');
  async function select(item: Item, shift: boolean) {
    if (!available(item.id) || selecting) return;
    const start = anchor.current;
    anchor.current = item.rank;
    const next = new Map(selected);
    if (!shift || start === undefined) {
      if (next.has(item.id)) next.delete(item.id);
      else next.set(item.id, item.duration);
    } else {
      setSelecting(true);
      try {
        const low = Math.min(start, item.rank),
          high = Math.max(start, item.rank);
        for (
          let rank = low - (low % pageSize);
          rank <= high;
          rank += pageSize
        ) {
          const page =
            pages.find((page) => page.rank === rank) ?? (await fetchPage(rank));
          for (const photo of page.items)
            if (photo.rank >= low && photo.rank <= high && available(photo.id))
              next.set(photo.id, photo.duration);
        }
      } catch (err) {
        setError((err as Error).message);
        return;
      } finally {
        setSelecting(false);
      }
    }
    setSelected(next);
  }

  async function submit(destination: string, ids: string[]) {
    for (let start = 0; start < ids.length; start += 1000) {
      const batch = ids.slice(start, start + 1000);
      const durations = Object.fromEntries(
        batch.map((id) => [id, selected.get(id)]),
      );
      try {
        const result = await request<Job[]>('transfer', {
          project: destination,
          ids: batch,
          durations,
        });
        setJobs(result);
      } catch (err) {
        setError((err as Error).message);
        setSelected((current) => {
          const next = new Map(current);
          for (const id of ids.slice(start)) next.set(id, selected.get(id));
          return next;
        });
        break;
      }
    }
  }
  function chooseProject(value: string) {
    setProject(value);
    anchor.current = undefined;
  }

  async function addProject(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating) return;
    const name = String(
      new FormData(event.currentTarget).get('name') ?? '',
    ).trim();
    if (!name) return setProjectError('Enter a project name.');
    if (projects.includes(name))
      return setProjectError('This project already exists.');
    setCreating(true);
    try {
      const created = await createFolder(name);
      setProjects((current) => [...new Set([...current, created])].sort());
      chooseProject(created);
      setNewProject(false);
    } catch (err) {
      setProjectError((err as Error).message);
    } finally {
      setCreating(false);
    }
  }

  const selection = [...selected.keys()].filter(available);
  return (
    <main className="mx-auto flex h-dvh max-w-7xl flex-col gap-4 p-4 sm:p-6 md:flex-row md:gap-6">
      <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
        <header className="flex items-center justify-between gap-3">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Media"
            render={<a href="/admin" />}
          >
            <ArrowLeftIcon />
          </Button>
          <h1 className="flex-1 text-xl font-semibold">iCloud Photos</h1>
        </header>
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 text-sm tabular-nums">
            {selection.length} selected
          </span>
          <Select
            items={projects.map((value) => ({ value, label: value }))}
            value={project || null}
            disabled={selecting}
            onValueChange={(value) => {
              if (value === '/') {
                setProjectError('');
                setNewProject(true);
              } else if (value) chooseProject(value);
            }}
          >
            <SelectTrigger
              aria-label="Destination project"
              className="w-40 max-w-1/2 sm:w-64"
            >
              <SelectValue placeholder="Project" />
            </SelectTrigger>
            <SelectContent align="end" alignItemWithTrigger={false}>
              <SelectGroup>
                {projects.map((name) => (
                  <SelectItem key={name} value={name}>
                    {name}
                  </SelectItem>
                ))}
                {projects.length > 0 && <SelectSeparator />}
                <SelectItem value="/">
                  <span className="flex items-center gap-1.5">
                    <PlusIcon /> New project…
                  </span>
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
          <Dialog
            open={newProject}
            onOpenChange={(open) => {
              if (!creating) setNewProject(open);
            }}
          >
            <DialogContent>
              <DialogTitle>New project</DialogTitle>
              <form onSubmit={addProject} className="grid gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="new-project">Project name</Label>
                  <Input
                    id="new-project"
                    name="name"
                    autoFocus
                    maxLength={80}
                    disabled={creating}
                    aria-invalid={!!projectError}
                    onChange={() => setProjectError('')}
                  />
                  {projectError && (
                    <p role="alert" className="text-destructive text-sm">
                      {projectError}
                    </p>
                  )}
                </div>
                <Button type="submit" disabled={creating}>
                  {creating ? 'Creating…' : 'Create project'}
                </Button>
              </form>
            </DialogContent>
          </Dialog>
          <Button
            disabled={!project || !selection.length || selecting}
            onClick={() => {
              setSelected(new Map());
              anchor.current = undefined;
              void submit(project, selection);
            }}
          >
            Transfer
          </Button>
        </div>
        {error && (
          <div role="alert" className="flex items-center gap-2 text-sm">
            {error}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setError('');
                setRefresh((n) => n + 1);
              }}
            >
              Retry
            </Button>
          </div>
        )}
        <h2 className="h-6 shrink-0 px-1 text-left font-semibold">{month}</h2>
        <div
          ref={scroll}
          className="min-h-0 flex-1 overflow-auto overscroll-contain p-1 [overflow-anchor:none]"
        >
          <div className="relative">
            <div
              ref={grid}
              style={{ transform: `translateY(${offset}px)` }}
              className="grid grid-cols-3 content-start gap-2 sm:grid-cols-5 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-7"
            >
              {slots.map((rank) => {
                const item = byRank.get(rank);
                if (!item)
                  return <Skeleton key={rank} className="aspect-square" />;
                const state = status.get(item.id);
                const destinations = imported.get(item.id) ?? [];
                const here = destinations.includes(project);
                const done = here || state === 'transferred';
                const names = done
                  ? [
                      project,
                      ...destinations.filter((name) => name !== project),
                    ]
                  : destinations;
                const projectsLabel = names.join(', ');
                const active = state === 'queued' || state === 'transferring';
                const picked = selected.has(item.id) && !done && !active;
                const label =
                  item.name +
                  ' · ' +
                  new Date(item.date).toISOString().slice(0, 10) +
                  (projectsLabel ? ' · Imported to ' + projectsLabel : '');
                return (
                  <div
                    key={rank}
                    data-photo={item.id}
                    data-date={item.date}
                    data-rank={item.rank}
                    className="relative aspect-square min-w-0"
                  >
                    <button
                      type="button"
                      aria-label={label}
                      title={label}
                      aria-pressed={picked}
                      disabled={done || active}
                      onClick={(event) => void select(item, event.shiftKey)}
                      className={cn(
                        'focus-visible:ring-ring absolute inset-0 size-full min-w-0 overflow-hidden rounded-lg outline-none focus-visible:ring-2',
                        picked && 'ring-primary ring-2 ring-offset-2',
                      )}
                    >
                      <Thumbnail
                        key={item.id}
                        id={item.id}
                        thumbnail={item.thumbnail}
                        visible={rank >= firstRank && rank < endRank}
                      />
                      {projectsLabel && (
                        <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/50 px-2 text-white">
                          <CheckIcon weight="bold" className="size-6" />
                          <span className="line-clamp-2 max-w-full text-sm font-medium break-all">
                            {projectsLabel}
                          </span>
                        </span>
                      )}
                      {(active || picked || state === 'failed') && (
                        <span
                          className={cn(
                            'absolute top-2 right-2 grid size-6 place-items-center rounded-full',
                            state === 'failed'
                              ? 'bg-destructive text-white'
                              : picked
                                ? 'bg-primary text-primary-foreground'
                                : 'bg-background text-foreground',
                          )}
                        >
                          {active ? (
                            <CircleNotchIcon className="animate-spin" />
                          ) : state === 'failed' ? (
                            <WarningCircleIcon />
                          ) : (
                            <CheckIcon />
                          )}
                        </span>
                      )}
                    </button>
                    {isVideo(item.name) && (
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between p-1 text-white drop-shadow-md">
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          className="pointer-events-auto"
                          aria-label={'Play ' + item.name}
                          onClick={() => {
                            setPlaybackError(false);
                            setPlaying(item);
                          }}
                        >
                          <PlayIcon weight="fill" />
                        </Button>
                        {item.duration !== undefined && (
                          <span className="pr-1 text-xs font-medium tabular-nums">
                            {durationText(item.duration)}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          {count === 0 && <p>No photos.</p>}
        </div>
      </section>
      <Dialog
        open={!!playing}
        onOpenChange={(open) => {
          if (!open) setPlaying(undefined);
        }}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogTitle>{playing?.name}</DialogTitle>
          {playing &&
            (playbackError ? (
              <p role="alert">Video preview unavailable.</p>
            ) : (
              <video
                className="max-h-[65dvh] w-full rounded-lg"
                controls
                autoPlay
                playsInline
                onError={() => setPlaybackError(true)}
                src={api + '?video=' + encodeURIComponent(playing.id)}
              />
            ))}
        </DialogContent>
      </Dialog>
      <aside
        className={cn(
          'flex min-h-0 flex-col gap-4 max-md:max-h-48 md:w-72 lg:w-80',
          !jobs.length && 'max-md:hidden',
        )}
      >
        <h2 className="flex h-8 shrink-0 items-center font-semibold">
          Transfers
        </h2>
        {!jobs.length && (
          <p className="text-muted-foreground text-sm">No transfers</p>
        )}
        <ul
          aria-label="Transfers"
          className="min-h-0 space-y-3 overflow-y-auto overscroll-contain"
        >
          {jobs.map((job) => (
            <li
              key={JSON.stringify([job.project, job.id])}
              className="flex items-center gap-3"
            >
              <MediaThumbnail
                name={job.name}
                source={recent.get(job.id) ?? thumbnailUrl(job.id)}
                compact
                className="relative size-14 shrink-0 rounded-md"
              />
              <div className="grid min-w-0 flex-1 gap-1">
                <span className="truncate text-sm font-medium" title={job.name}>
                  {job.name || 'Queued'}
                </span>
                <div className="text-muted-foreground flex items-center gap-2 text-xs">
                  <span className="min-w-0 flex-1 truncate" title={job.project}>
                    {job.project}
                  </span>
                  {job.status === 'transferred' ? (
                    <CheckIcon aria-label="Transferred" className="size-4" />
                  ) : job.status === 'failed' ? null : (
                    <span className="shrink-0 tabular-nums">
                      {job.status === 'queued'
                        ? 'Queued'
                        : job.size
                          ? uploadSize(job.bytes, job.size)
                          : 'Starting…'}
                    </span>
                  )}
                </div>
                {job.status === 'failed' ? (
                  <span className="text-destructive text-xs">{job.error}</span>
                ) : (
                  <Progress
                    aria-label={'Transfer ' + (job.name || job.project)}
                    value={
                      job.status === 'transferred' ? job.size || 1 : job.bytes
                    }
                    max={job.size || 1}
                  />
                )}
              </div>
              {job.status === 'failed' && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void submit(job.project, [job.id])}
                >
                  Retry
                </Button>
              )}
            </li>
          ))}
        </ul>
      </aside>
    </main>
  );
}
