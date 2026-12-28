import { cn } from 'cn';
import { MediaDateFilter, dateBounds, dateText } from './MediaDateFilter';
import type { DateRange } from 'react-day-picker';
import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import {
  ArrowClockwiseIcon,
  ArrowCounterClockwiseIcon,
  CaretLeftIcon,
  CaretRightIcon,
  CheckIcon,
  CopyIcon,
  ListIcon,
  SquaresFourIcon,
  TrashIcon,
  XIcon,
} from '@phosphor-icons/react';
import { MediaAccess } from './MediaAccess';
import { MediaPreview } from './MediaPreview';
import { MediaProjects } from './MediaProjects';
import { MediaUpload } from './MediaUpload';
import { MediaRowContent, MediaThumbnail, mediaRowClass } from './MediaRow';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  displayName,
  durationText,
  fileSize,
  isVideo,
  projectFor,
  type MediaObject,
  type LibraryPage,
} from '@lib/media';
import { errorMessage, mediaRequest } from '@lib/media-client';

type View = 'gallery' | 'list';
type LibraryProps = {
  initialView: View;
  initialProjects?: string[];
  initialLibrary?: LibraryPage;
};

type Deletion = {
  object: MediaObject;
  pending?: boolean;
  error?: string;
};

type CopyFeedback = 'copied' | 'failed';

function StableButtonLabel({
  idle,
  active,
  switched,
}: {
  idle: string;
  active: string;
  switched: boolean;
}) {
  return (
    <span className="inline-grid place-items-center">
      <span className={cn('col-start-1 row-start-1', switched && 'invisible')}>
        {idle}
      </span>
      <span className={cn('col-start-1 row-start-1', !switched && 'invisible')}>
        {active}
      </span>
    </span>
  );
}

function MediaActions({
  object,
  list,
  ready,
  copy,
  onCopy,
  onDelete,
}: {
  object: MediaObject;
  list: boolean;
  ready: boolean;
  copy?: CopyFeedback;
  onCopy: () => void;
  onDelete: (trigger: HTMLButtonElement) => void;
}) {
  const filename = displayName(object.key);
  const variant = list ? 'ghost' : 'secondary';
  const size = list ? 'icon' : 'icon-sm';

  return (
    <div
      className={cn(
        'flex items-center gap-1',
        !list && 'absolute top-2 right-2 z-10',
      )}
    >
      {object.publicUrl && (
        <Button
          variant={variant}
          size={size}
          aria-label={`Copy link to ${filename}`}
          disabled={!ready}
          onClick={onCopy}
        >
          {copy === 'copied' ? (
            <CheckIcon />
          ) : copy === 'failed' ? (
            <XIcon />
          ) : (
            <CopyIcon />
          )}
        </Button>
      )}
      <Button
        variant={variant}
        size={size}
        aria-label={`Delete ${filename}`}
        disabled={!ready}
        onClick={(event) => onDelete(event.currentTarget)}
      >
        <TrashIcon />
      </Button>
    </div>
  );
}

function loadedOn(object: MediaObject) {
  return object.modified ? dateText(new Date(object.modified)) : '—';
}

function MediaLibrary({
  initialView,
  initialProjects,
  initialLibrary,
  ready,
}: LibraryProps & { ready: boolean }) {
  const [view, setView] = useState<View>(initialView);
  const [projects, setProjects] = useState(initialProjects ?? []);
  const [project, setProject] = useState(initialProjects?.[0] ?? '');
  const [projectPane, setProjectPane] = useState(false);
  const openProjects = useRef<HTMLButtonElement>(null);
  const backToMedia = useRef<HTMLButtonElement>(null);

  function showProjects(show: boolean) {
    setProjectPane(show);
    requestAnimationFrame(() =>
      (show ? backToMedia : openProjects).current?.focus(),
    );
  }

  const [dates, setDates] = useState<DateRange>();
  const [page, setPage] = useState<LibraryPage>(
    initialLibrary ?? { objects: [] },
  );
  const [changes, setChanges] = useState<Record<string, MediaObject | null>>(
    {},
  );
  const [loading, setLoading] = useState(!initialLibrary);
  const warmLibrary = useRef(initialLibrary);
  const [projectsError, setProjectsError] = useState('');
  const [libraryError, setLibraryError] = useState('');
  const [retry, setRetry] = useState(0);
  const request = useRef<AbortController | null>(null);
  const [preview, setPreview] = useState<MediaObject>();
  const [degrees, setDegrees] = useState(0);
  const [saving, setSaving] = useState(false);
  const [rotationError, setRotationError] = useState('');

  function rotate(angle: number) {
    setRotationError('');
    setDegrees((current) => (current + angle + 360) % 360);
  }
  async function saveRotation() {
    if (!preview || saving || !degrees) return;
    setSaving(true);
    try {
      const updated = await mediaRequest<MediaObject>({}, 'POST', {
        action: 'rotate',
        key: preview.key,
        revision: preview.revision,
        degrees,
      });
      setChanges((items) => ({ ...items, [updated.key]: updated }));
      setPreview(updated);
      setDegrees(0);
      setRotationError('');
    } catch (err) {
      setRotationError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const [deletion, setDeletion] = useState<Deletion>();
  const [copy, setCopy] = useState<{ key: string; feedback: CopyFeedback }>();
  useEffect(() => {
    if (!copy) return;
    const timeout = window.setTimeout(() => setCopy(undefined), 2000);
    return () => window.clearTimeout(timeout);
  }, [copy]);

  const lastThumbnail = useRef<HTMLButtonElement>(null);
  const lastDeleteTrigger = useRef<HTMLButtonElement>(null);
  const activeView = useRef<HTMLButtonElement>(null);

  async function copyLink(object: MediaObject) {
    if (!object.publicUrl) return;
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(object.publicUrl);
      } else {
        const input = document.createElement('textarea');
        input.value = object.publicUrl;
        input.className = 'fixed top-0 opacity-0';
        document.body.append(input);
        try {
          input.select();
          if (!document.execCommand('copy')) throw new Error('Copy failed');
        } finally {
          input.remove();
        }
      }
      setCopy({ key: object.key, feedback: 'copied' });
    } catch {
      setCopy({ key: object.key, feedback: 'failed' });
    }
  }

  function confirmDelete(
    object: MediaObject,
    trigger: HTMLButtonElement | null,
  ) {
    lastDeleteTrigger.current = trigger;
    setDeletion({ object });
  }

  useEffect(() => {
    if (initialProjects && retry === 0) return;
    const controller = new AbortController();
    setProjectsError('');
    mediaRequest<string[]>({}, 'GET', undefined, controller.signal)
      .then((names) => {
        if (controller.signal.aborted) return;
        setProjects((current) => [...new Set([...current, ...names])].sort());
        setProject((current) => current || names[0] || '');
      })
      .catch((error) => {
        if (!controller.signal.aborted) setProjectsError(errorMessage(error));
      });
    return () => controller.abort();
  }, [initialProjects, retry]);

  const loadPage = useCallback(
    async (controller: AbortController, cursor?: string) => {
      if (!project) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setLibraryError('');
      const query = {
        project,
        ...dateBounds(dates),
      };
      try {
        let response: LibraryPage;
        let next = cursor;
        do {
          response = await mediaRequest<LibraryPage>(
            next ? { ...query, cursor: next } : query,
            'GET',
            undefined,
            controller.signal,
          );
          next = response.cursor;
        } while (!response.objects.length && next);
        if (controller.signal.aborted) return;
        setPage((previous) => ({
          ...response,
          objects: cursor
            ? [...previous.objects, ...response.objects]
            : response.objects,
        }));
      } catch (error) {
        if (!controller.signal.aborted) setLibraryError(errorMessage(error));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [project, dates],
  );

  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    const preload = warmLibrary.current;
    warmLibrary.current = undefined;
    if (!preload || (!preload.objects.length && preload.cursor)) {
      setPage((previous) => ({ objects: previous.objects }));
      void loadPage(controller, preload?.cursor);
    }
    return () => controller.abort();
  }, [loadPage, retry]);

  function rememberView(values: string[]) {
    if (!values.length) return;
    const next = values[0] === 'list' ? 'list' : 'gallery';
    setView(next);
    document.cookie =
      'media_view=' + next + '; Max-Age=31536000; Path=/admin; SameSite=Lax';
  }

  async function deleteMedia() {
    if (!deletion || deletion.pending) return;
    const { object } = deletion;
    const { key } = object;
    setDeletion({ object, pending: true });
    try {
      await mediaRequest({}, 'DELETE', { key });
      setChanges((items) => ({ ...items, [key]: null }));
      setPreview((current) => (current?.key === key ? undefined : current));
      setDeletion(undefined);
    } catch (error) {
      setDeletion({ object, error: errorMessage(error) });
    }
  }

  const items = useMemo(() => {
    const range = dateBounds(dates);
    return Object.values({
      ...Object.fromEntries(page.objects.map((image) => [image.key, image])),
      ...changes,
    })
      .filter((image): image is MediaObject =>
        Boolean(
          image &&
            projectFor(image.key) === project &&
            (!range ||
              (image.modified >= range.start && image.modified < range.end)),
        ),
      )
      .sort((a, b) => b.modified.localeCompare(a.modified));
  }, [page.objects, changes, project, dates]);

  function addProject(name: string) {
    setProjects((items) => [...new Set([...items, name])].sort());
    setProject((current) => current || name);
  }

  const error = projectsError || libraryError;

  function mediaButton(object: MediaObject) {
    const name = displayName(object.key);
    const list = view === 'list';
    return (
      <Button
        variant="ghost"
        className={cn(
          'relative h-auto w-full disabled:opacity-100',
          list
            ? cn(mediaRowClass, 'justify-start')
            : 'aspect-4/3 overflow-hidden p-0',
        )}
        disabled={!ready}
        aria-label={list ? undefined : 'Open ' + name}
        onClick={(event) => {
          lastThumbnail.current = event.currentTarget;
          setDegrees(0);
          setRotationError('');
          setPreview(object);
        }}
      >
        {list ? (
          <MediaRowContent
            name={name}
            source={object.thumbnailUrl}
            detail={`${loadedOn(object)} – ${fileSize(object.size)}`}
          />
        ) : (
          <MediaThumbnail
            duration={object.duration}
            name={name}
            source={object.thumbnailUrl}
            className="absolute inset-0"
          />
        )}
      </Button>
    );
  }

  return (
    <section
      aria-label="Media"
      className="grid md:grid-cols-[12rem_minmax(0,1fr)] md:gap-6"
    >
      <aside
        className={cn(
          'min-w-0 px-1 py-6 md:sticky md:top-0 md:max-h-dvh md:self-start md:overflow-y-auto',
          !projectPane && 'max-md:hidden',
        )}
      >
        <Button
          ref={backToMedia}
          variant="ghost"
          size="sm"
          className="mb-3 md:hidden"
          onClick={() => showProjects(false)}
        >
          Media <CaretRightIcon data-icon="inline-end" />
        </Button>
        <MediaProjects
          projects={projects}
          selected={project}
          ready={ready}
          onSelect={(selected) => {
            setProject(selected);
            if (projectPane) showProjects(false);
          }}
          onCreated={addProject}
        />
      </aside>
      <div className={cn('min-w-0', projectPane && 'max-md:hidden')}>
        <MediaUpload
          projectNavigation={
            <Button
              ref={openProjects}
              variant="ghost"
              size="icon-sm"
              aria-label="Show projects"
              className="md:hidden"
              disabled={!ready}
              onClick={() => showProjects(true)}
            >
              <CaretLeftIcon />
            </Button>
          }
          ready={ready}
          project={project}
          projects={projects}
          onUploaded={(object) =>
            setChanges((items) => ({ ...items, [object.key]: object }))
          }
          onProjectCreated={addProject}
        >
          <div className="flex items-center justify-between gap-2 pb-3">
            <MediaDateFilter dates={dates} onChange={setDates} ready={ready} />
            <ToggleGroup
              className="shrink-0"
              value={[view]}
              onValueChange={rememberView}
              aria-label="Media view"
              disabled={!ready}
              spacing={1}
            >
              <ToggleGroupItem
                value="gallery"
                ref={view === 'gallery' ? activeView : undefined}
                aria-label="Gallery"
                className="size-8 p-0"
              >
                <SquaresFourIcon />
              </ToggleGroupItem>
              <ToggleGroupItem
                value="list"
                ref={view === 'list' ? activeView : undefined}
                aria-label="List"
                className="size-8 p-0"
              >
                <ListIcon />
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
        </MediaUpload>
        {error || !items.length ? (
          <div
            role="status"
            className="text-muted-foreground my-4 flex items-center gap-2 text-sm"
          >
            {error || (loading ? 'Loading media…' : 'No media to show.')}
            {error && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setRetry(retry + 1)}
              >
                Retry
              </Button>
            )}
          </div>
        ) : null}

        {items.length > 0 && (
          <ul
            className={cn(
              'my-3',
              view === 'gallery' &&
                'grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4',
            )}
            aria-label="Media files"
          >
            {items.map((object) => (
              <li
                key={object.key}
                className={cn(
                  'relative grid min-w-0',
                  view === 'list' &&
                    'grid-cols-[minmax(0,1fr)_auto] items-center gap-1',
                )}
              >
                {mediaButton(object)}
                <MediaActions
                  object={object}
                  list={view === 'list'}
                  ready={ready}
                  copy={copy?.key === object.key ? copy.feedback : undefined}
                  onCopy={() => void copyLink(object)}
                  onDelete={(trigger) => confirmDelete(object, trigger)}
                />
              </li>
            ))}
          </ul>
        )}
        {page.cursor && (
          <Button
            variant="outline"
            className="mt-2"
            disabled={loading}
            onClick={() => {
              if (request.current) void loadPage(request.current, page.cursor);
            }}
          >
            <StableButtonLabel
              idle="Load more"
              active="Loading…"
              switched={loading}
            />
          </Button>
        )}

        <span role="status" className="sr-only">
          {copy?.feedback === 'copied' && 'Link copied.'}
          {copy?.feedback === 'failed' && 'Could not copy the link.'}
        </span>

        <Dialog
          open={Boolean(preview)}
          onOpenChange={(open) => {
            if (!open && !saving) setPreview(undefined);
          }}
        >
          <DialogContent
            className="max-sm:flex max-sm:max-h-[calc(100dvh-2rem)] max-sm:flex-col max-sm:overflow-y-auto sm:max-w-2xl"
            finalFocus={() =>
              lastThumbnail.current?.isConnected
                ? lastThumbnail.current
                : activeView.current
            }
          >
            {preview && (
              <>
                <DialogHeader className="shrink-0">
                  <DialogTitle>{displayName(preview.key)}</DialogTitle>
                  <DialogDescription>
                    {[
                      projectFor(preview.key),
                      loadedOn(preview),
                      fileSize(preview.size),
                      ...(preview.duration === undefined
                        ? []
                        : [durationText(preview.duration)]),
                    ].join(' · ')}
                  </DialogDescription>
                </DialogHeader>
                <MediaPreview
                  key={preview.url}
                  item={preview}
                  degrees={degrees}
                />
                {rotationError && (
                  <p role="alert" className="text-destructive text-sm">
                    {rotationError}
                  </p>
                )}
                {copy?.key === preview.key && copy.feedback === 'failed' && (
                  <p className="text-destructive text-sm">
                    Could not copy the link.
                  </p>
                )}
                <DialogFooter className="shrink-0 border-t-0 bg-transparent">
                  {!isVideo(preview.key) && (
                    <div className="flex justify-center gap-1 sm:mr-auto">
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label="Rotate left"
                        disabled={saving}
                        onClick={() => rotate(-90)}
                      >
                        <ArrowCounterClockwiseIcon />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label="Rotate right"
                        disabled={saving}
                        onClick={() => rotate(90)}
                      >
                        <ArrowClockwiseIcon />
                      </Button>
                    </div>
                  )}
                  {degrees !== 0 ? (
                    <>
                      <Button
                        variant="outline"
                        disabled={saving}
                        onClick={() => rotate(-degrees)}
                      >
                        Cancel
                      </Button>
                      <Button disabled={saving} onClick={saveRotation}>
                        <StableButtonLabel
                          idle="Save"
                          active="Saving…"
                          switched={saving}
                        />
                      </Button>
                    </>
                  ) : (
                    <>
                      {preview.publicUrl && (
                        <Button
                          variant="outline"
                          onClick={() => void copyLink(preview)}
                        >
                          <StableButtonLabel
                            idle="Copy link"
                            active="Copied"
                            switched={
                              copy?.key === preview.key &&
                              copy.feedback === 'copied'
                            }
                          />
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        onClick={(event) =>
                          confirmDelete(preview, event.currentTarget)
                        }
                      >
                        Delete
                      </Button>
                    </>
                  )}
                </DialogFooter>
              </>
            )}
          </DialogContent>
          <AlertDialog
            open={Boolean(deletion)}
            onOpenChange={(open) => {
              if (!open && !deletion?.pending) setDeletion(undefined);
            }}
          >
            <AlertDialogContent
              finalFocus={() =>
                lastDeleteTrigger.current?.isConnected
                  ? lastDeleteTrigger.current
                  : activeView.current
              }
            >
              {deletion && (
                <>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Delete this file?</AlertDialogTitle>
                    <AlertDialogDescription>
                      {displayName(deletion.object.key)} will be removed. Links
                      to this file will stop working.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  {deletion.error && (
                    <p role="alert" className="text-destructive text-sm">
                      {deletion.error}
                    </p>
                  )}
                  <AlertDialogFooter>
                    <AlertDialogCancel disabled={deletion.pending}>
                      Cancel
                    </AlertDialogCancel>
                    <AlertDialogAction
                      variant="destructive"
                      disabled={deletion.pending}
                      onClick={deleteMedia}
                    >
                      Delete
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </>
              )}
            </AlertDialogContent>
          </AlertDialog>
        </Dialog>
      </div>
    </section>
  );
}

export function MediaAdmin(
  props: LibraryProps & {
    signedIn: boolean;
    tailnet: boolean;
    canEnroll: boolean;
    hasPasskeys: boolean;
  },
) {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  if (!props.signedIn) {
    return (
      <main className="grid min-h-dvh place-items-center px-4 py-8">
        <section className="grid justify-items-center gap-4 text-center">
          <a href="/" aria-label="womogenes home">
            <img src="/favicon.svg" alt="" width={48} height={48} />
          </a>
          <h1 className="text-2xl font-semibold tracking-tight">Media</h1>
          <MediaAccess {...props} ready={ready} />
        </section>
      </main>
    );
  }

  return (
    <main className="mx-auto min-h-dvh max-w-6xl px-4 pb-12 max-[360px]:px-3 sm:px-6">
      <header className="flex h-14 items-center justify-between border-b text-sm">
        <a href="/" className="text-muted-foreground hover:text-foreground">
          William Y. Feng
        </a>
        {!props.tailnet && (
          <div className="flex items-center gap-1">
            {import.meta.env.DEV && (
              <Button
                variant="ghost"
                render={<a href="/admin/experimental-icloud-transfer/" />}
              >
                iCloud
              </Button>
            )}
            <MediaAccess {...props} ready={ready} />
          </div>
        )}
      </header>
      <MediaLibrary {...props} ready={ready} />
    </main>
  );
}
