import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { PlusIcon } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Progress } from '@/components/ui/progress';
import { MediaRowContent, mediaRowClass } from './MediaRow';
import {
  maxUploadSize,
  mediaType,
  mediaTypes,
  uploadSize,
  type MediaObject,
} from '@lib/media';
import {
  createFolder,
  errorMessage,
  fileFromUrl,
  uploadMedia,
} from '@lib/media-client';

const formats = Object.keys(mediaTypes)
  .map((extension) => '.' + extension)
  .join(',');

type Job = {
  file: File;
  project: string;
  id: string;
  uploadedBytes: number;
  thumbnail?: Blob;
  error?: string;
};
type Upload = {
  files: File[];
  url: string;
  project: string;
  error?: string;
  submitting?: boolean;
};

export function MediaUpload({
  children,
  projectNavigation,
  ready,
  project,
  projects,
  onUploaded,
  onProjectCreated,
}: {
  children: ReactNode;
  projectNavigation: ReactNode;
  ready: boolean;
  project: string;
  projects: string[];
  onUploaded: (object: MediaObject) => void;
  onProjectCreated: (name: string) => void;
}) {
  const [upload, setUpload] = useState<Upload>();
  const [jobs, setJobs] = useState<Job[]>([]);
  const download = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const pending = useRef<Job[]>([]);
  const active = useRef(0);

  function openUpload(selected: File[] = []) {
    setUpload({
      files: selected,
      url: '',
      project: project || projects[0] || '+new',
    });
  }

  function patchJob({ id }: Job, patch: Partial<Job>) {
    setJobs((items) =>
      items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
  }

  function pump() {
    while (active.current < 4 && pending.current.length) {
      const job = pending.current.shift()!;
      active.current++;
      void uploadMedia(job.file, job.project, job.id, {
        onProgress: (uploadedBytes) => patchJob(job, { uploadedBytes }),
        onPreview: (thumbnail) => patchJob(job, { thumbnail }),
      })
        .then((object) => {
          onUploaded(object);
          setJobs((items) => items.filter((item) => item.id !== job.id));
        })
        .catch((error) => patchJob(job, { error: errorMessage(error) }))
        .finally(() => {
          active.current--;
          pump();
        });
    }
  }

  async function startBatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!upload || upload.submitting) return;
    const url = upload.url.trim();
    if (!upload.files.length && !url) return;
    const { files, project: targetProject } = upload;
    const newName = String(
      new FormData(event.currentTarget).get('name') ?? '',
    ).trim();
    if (
      files.some(
        (file) =>
          !mediaType(file.name) ||
          !file.size ||
          file.size > maxUploadSize(file.name),
      )
    ) {
      setUpload({
        ...upload,
        error: 'Choose supported images up to 100 MiB or videos up to 1 GiB.',
      });
      return;
    }
    setUpload({ ...upload, submitting: true, error: undefined });
    const controller = new AbortController();
    try {
      const batchFiles = [...files];
      if (url) {
        download.current = controller;
        batchFiles.push(await fileFromUrl(url, controller.signal));
        if (controller.signal.aborted) return;
        download.current = null;
      }
      let target = targetProject;
      if (target === '+new') {
        target = projects.includes(newName)
          ? newName
          : await createFolder(newName);
        onProjectCreated(target);
      }
      const batch = batchFiles.map((file) => ({
        file,
        project: target,
        uploadedBytes: 0,
        id: Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) =>
          byte.toString(16).padStart(2, '0'),
        ).join(''),
      }));
      setJobs((items) => [...items, ...batch]);
      pending.current.push(...batch);
      setUpload(undefined);
      pump();
    } catch (error) {
      if (controller.signal.aborted) return;
      download.current = null;
      setUpload({ ...upload, error: errorMessage(error) });
    }
  }

  function retryJob(job: Job) {
    patchJob(job, { uploadedBytes: 0, error: undefined });
    pending.current.push(job);
    pump();
  }

  const projectOptions = [
    ...projects.map((name) => ({ value: name, label: name })),
    { value: '+new', label: 'New project…' },
  ];

  return (
    <>
      <div className="my-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-1">
          {projectNavigation}
          <h1
            className="truncate text-2xl font-semibold tracking-tight"
            title={project || 'Media'}
          >
            {project || 'Media'}
          </h1>
        </div>
        <Dialog
          open={Boolean(upload)}
          disablePointerDismissal
          onOpenChange={(open) => {
            if (open) openUpload();
            else if (!upload?.submitting || download.current) {
              download.current?.abort();
              download.current = null;
              setUpload(undefined);
            }
          }}
        >
          <DialogTrigger
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              if (event.dataTransfer.files.length)
                openUpload(Array.from(event.dataTransfer.files));
            }}
            render={<Button disabled={!ready} />}
          >
            <PlusIcon data-icon="inline-start" /> Upload
          </DialogTrigger>
          <DialogContent overlayClassName="bg-black/40">
            <DialogTitle>Upload</DialogTitle>
            {upload && (
              <form onSubmit={startBatch} className="grid gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="upload-project">Project</Label>
                  <Select
                    items={projectOptions}
                    value={upload.project}
                    disabled={upload.submitting}
                    onValueChange={(project) => {
                      if (project) setUpload({ ...upload, project });
                    }}
                  >
                    <SelectTrigger id="upload-project" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent align="start" alignItemWithTrigger={false}>
                      <SelectGroup>
                        {projectOptions.map(({ value, label }) => (
                          <SelectItem key={value} value={value}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
                {upload.project === '+new' && (
                  <div className="grid gap-2">
                    <Label htmlFor="project-name">Project name</Label>
                    <Input
                      id="project-name"
                      name="name"
                      maxLength={80}
                      disabled={upload.submitting}
                      required
                    />
                  </div>
                )}
                <div className="grid gap-2">
                  <Label htmlFor="files">
                    Files
                    {upload.files.length
                      ? ` (${upload.files.length} selected)`
                      : ''}
                  </Label>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={upload.submitting}
                    onClick={() => fileInput.current?.click()}
                  >
                    {upload.files.length ? 'Change files' : 'Choose files'}
                  </Button>
                  <Input
                    ref={fileInput}
                    id="files"
                    type="file"
                    className="hidden"
                    multiple
                    accept={formats}
                    onChange={(event) => {
                      const files = Array.from(event.currentTarget.files ?? []);
                      setUpload((current) =>
                        current
                          ? { ...current, files, error: undefined }
                          : current,
                      );
                    }}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="media-url">Media URL</Label>
                  <Input
                    id="media-url"
                    type="url"
                    placeholder="https://"
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={upload.url}
                    disabled={upload.submitting}
                    onChange={(event) =>
                      setUpload({
                        ...upload,
                        url: event.target.value,
                        error: undefined,
                      })
                    }
                  />
                </div>
                {upload.error && (
                  <p role="alert" className="text-destructive text-sm">
                    {upload.error}
                  </p>
                )}
                <Button
                  type="submit"
                  disabled={
                    (!upload.files.length && !upload.url.trim()) ||
                    upload.submitting
                  }
                >
                  {upload.submitting
                    ? upload.url.trim()
                      ? 'Downloading…'
                      : 'Starting…'
                    : 'Upload'}
                </Button>
              </form>
            )}
          </DialogContent>
        </Dialog>
      </div>
      {children}
      {jobs.length > 0 && (
        <ul className="my-3" aria-label="Upload queue">
          {jobs.map((job) => {
            const bytes = uploadSize(job.uploadedBytes, job.file.size);
            return (
              <li key={job.id} className={mediaRowClass}>
                <MediaRowContent
                  name={job.file.name}
                  source={job.thumbnail}
                  detail={job.error ?? bytes}
                  error={Boolean(job.error)}
                  progress={
                    !job.error && (
                      <Progress
                        className="w-24 min-w-8 max-sm:w-16"
                        value={job.uploadedBytes}
                        max={job.file.size}
                        aria-label={'Upload progress for ' + job.file.name}
                        aria-valuetext={bytes}
                      />
                    )
                  }
                />
                {job.error && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => retryJob(job)}
                  >
                    Retry
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
