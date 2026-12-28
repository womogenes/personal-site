import { createHash } from 'node:crypto';
import { HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  bucket,
  listMediaFiles,
  mediaKey,
  previewKey,
  safeObjectKey,
  storage,
} from '@lib/b2-media';
import {
  isVideo,
  isHeic,
  maxPreviewSize,
  maxUploadSize,
  mediaType,
  projectFor,
  uploadName,
} from '@lib/media';
import { cachedPhoto, run, thumbnail } from './bridge';

export type Job = {
  id: string;
  project: string;
  name: string;
  bytes: number;
  size: number;
  status: 'queued' | 'transferring' | 'transferred' | 'failed';
  error?: string;
  duration?: number;
};
type Store = NonNullable<ReturnType<typeof storage>>;
const jobs = new Map<string, Job>();
const pending: Job[] = [];
let active = 0;
const keyFor = (project: string, id: string) => JSON.stringify([project, id]);
const digest = (id: string) =>
  createHash('sha256')
    .update('icloud:' + id)
    .digest('hex');

// Backfilled uploads keep their original URLs. Older imports may only have
// the short digest in their filename, so use it when metadata is absent.
export async function imported(store: Store, ids: string[], project?: string) {
  const wanted = new Map<string, string>();
  for (const id of ids) {
    const hash = digest(id);
    wanted.set(hash, id);
    wanted.set(hash.slice(0, 16), id);
  }
  const found = new Map<string, Set<string>>();
  let cursor: string | undefined;
  do {
    const page = await listMediaFiles(store, project, cursor);
    // A folder marker or any descendant confirms that this destination exists.
    if (project && !cursor && !page.files.length && !page.nextFileName)
      throw new Error('folder');
    for (const { fileName, fileInfo } of page.files) {
      if (!safeObjectKey(fileName)) continue;
      const hash =
        fileInfo?.icloud ?? fileName.match(/--([a-f0-9]{16})\.[^.]+$/)?.[1];
      const id = hash && wanted.get(hash);
      if (!id) continue;
      const paths = found.get(id) ?? new Set<string>();
      paths.add(projectFor(fileName));
      found.set(id, paths);
    }
    cursor = page.nextFileName;
  } while (cursor);
  return found;
}

export function snapshot() {
  return [...jobs.values()];
}

export async function enqueue(
  store: Store,
  project: string,
  ids: string[],
  durations?: Record<string, number>,
) {
  const existing = await imported(store, ids, project);
  for (const id of ids) {
    if (existing.get(id)?.has(project)) continue;
    const key = keyFor(project, id);
    const previous = jobs.get(key);
    if (previous?.status === 'queued' || previous?.status === 'transferring')
      continue;
    const photo = cachedPhoto(id) ?? previous;
    const job: Job = {
      project,
      id,
      name: photo?.name ?? '',
      size: photo?.size ?? 0,
      duration: photo?.duration ?? durations?.[id],
      bytes: 0,
      status: 'queued',
    };
    jobs.delete(key);
    jobs.set(key, job);
    pending.push(job);
  }
  pump(store);
}

function pump(store: Store) {
  while (active < 16 && pending.length) {
    const job = pending.shift()!;
    active++;
    job.status = 'transferring';
    transfer(store, job)
      .then(() => {
        job.status = 'transferred';
        job.bytes = job.size;
        // Completed jobs are brief notifications. B2 is authoritative thereafter.
        const key = keyFor(job.project, job.id);
        setTimeout(() => {
          if (jobs.get(key) === job) jobs.delete(key);
        }, 5000).unref();
      })
      .catch((err) => {
        job.status = 'failed';
        job.error =
          err.message === 'auth'
            ? 'Run rclone config reconnect icloud: and retry.'
            : err.message === 'convert'
              ? 'HEIC conversion failed. Check ImageMagick.'
              : err.message === 'unsupported'
                ? 'Unsupported image.'
                : 'Transfer failed.';
      })
      .finally(() => {
        active--;
        pump(store);
      });
  }
}

// Bound full-resolution HEIC decoding separately from the 16 network workers.
const waiting: Array<() => void> = [];
let decoders = 4;
function acquireDecoder() {
  if (decoders > 0) {
    decoders--;
    return;
  }
  return new Promise<void>((resolve) => waiting.push(resolve));
}
function releaseDecoder() {
  const next = waiting.shift();
  if (next) next();
  else decoders++;
}

async function transfer(store: Store, job: Job) {
  const { client } = store;
  const [photo] = await run({ action: 'lookup', ids: [job.id] });
  if (photo?.id !== job.id) throw new Error('lookup');
  job.name = photo.name;
  job.size = photo.size;
  const convert = isHeic(photo.name);
  const name = uploadName(photo.name);
  const type = mediaType(name);
  if (
    !type ||
    !photo.original ||
    !photo.size ||
    photo.size > maxUploadSize(photo.name)
  )
    throw new Error('unsupported');
  const hash = digest(job.id);
  const key = mediaKey(job.project, name, hash.slice(0, 16));
  try {
    await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return;
  } catch (err) {
    if (
      (err as { $metadata?: { httpStatusCode?: number } }).$metadata
        ?.httpStatusCode !== 404
    )
      throw err;
  }
  const metadata: Record<string, string> = { icloud: hash };
  if (
    isVideo(photo.name) &&
    typeof job.duration === 'number' &&
    Number.isFinite(job.duration) &&
    job.duration >= 0
  )
    metadata.duration = String(job.duration);
  if (photo.thumb) {
    const jpeg = await thumbnail(job.id, photo);
    if (jpeg.length <= maxPreviewSize) {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: previewKey(key, 'jpg'),
          Body: jpeg,
          ContentType: 'image/jpeg',
        }),
      );
      metadata.preview = 'jpg';
    }
  }
  const destination = await getSignedUrl(
    client,
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      ContentType: type,
      ContentLength: convert ? undefined : photo.size,
      Metadata: metadata,
    }),
    {
      expiresIn: 600,
      signableHeaders: new Set(['content-type', 'content-length']),
    },
  );
  if (convert) await acquireDecoder();
  try {
    await run(
      {
        action: 'transfer',
        source: photo.original,
        destination,
        convert,
        contentType: type,
        size: photo.size,
      },
      (bytes) => (job.bytes = bytes),
    );
  } finally {
    if (convert) releaseDecoder();
  }
}
