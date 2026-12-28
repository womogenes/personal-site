import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { spawn, execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';

export type Photo = {
  id: string;
  name: string;
  size: number;
  date: number;
  duration?: number;
};
type Resource = Photo & {
  thumb?: string;
  thumbSize?: number;
  thumbChecksum?: string;
  original?: string;
  video?: string;
};

const directory = resolve(homedir(), '.cache/personal-site/icloud');
const binary = resolve(directory, 'icloud-bridge');
let cache: DatabaseSync | undefined;
let build: Promise<void> | undefined;
async function compile() {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  cache = new DatabaseSync(resolve(directory, 'thumbnails.sqlite'));
  cache.exec(`
    PRAGMA page_size=4096;
    PRAGMA max_page_count=262144;
    PRAGMA busy_timeout=2000;
    CREATE TABLE IF NOT EXISTS thumbnails (key TEXT PRIMARY KEY, jpeg BLOB NOT NULL, used INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS recently_used ON thumbnails(used);
  `);
  await promisify(execFile)('go', ['build', '-o', binary, '.'], {
    cwd: 'src/icloud/rclone',
    timeout: 180000,
  });
}

// URLs stay on the server. Never put Apple or B2 signatures in argv or logs.
export function run(command: { action: 'count' }): Promise<number>;
export function run(
  command: object,
  progress?: (bytes: number) => void,
): Promise<Resource[]>;
export async function run(command: object, progress?: (bytes: number) => void) {
  build ??= compile().catch(() => {
    build = undefined;
    throw new Error('build');
  });
  await build;
  const child = spawn(binary, [], {
    stdio: ['pipe', 'pipe', 'ignore'],
    timeout: progress ? 1800000 : 50000,
  });
  const finished = new Promise<boolean>((resolve) => {
    child.once('error', () => resolve(false));
    child.once('close', (code) => resolve(code === 0));
  });
  child.stdin.on('error', () => {});
  child.stdin.end(JSON.stringify(command));
  let photos: Resource[] | number | undefined;
  let failure = '';
  for await (const line of createInterface({ input: child.stdout })) {
    const message = JSON.parse(line);
    if (message.error) failure = message.error;
    if (message.photos) photos = message.photos;
    if (Number.isSafeInteger(message.count)) photos = message.count;
    if (message.bytes !== undefined) progress?.(message.bytes);
  }
  if (!(await finished) || failure || (photos === undefined && !progress))
    throw new Error(failure || 'bridge');
  return photos ?? [];
}

// Share in-flight requests and reuse recent rank windows on reload.
const pages = new Map<
  number,
  { expires: number; photos: Promise<Resource[]> }
>();
export function photoPage(rank: number) {
  const current = pages.get(rank);
  if (current && current.expires > Date.now()) return current.photos;
  const photos = run({ action: 'page', rank, limit: 48 }).catch((error) => {
    if (pages.get(rank)?.photos === photos) pages.delete(rank);
    throw error;
  });
  pages.delete(rank);
  pages.set(rank, { expires: Date.now() + 120_000, photos });
  if (pages.size > 12) pages.delete(pages.keys().next().value!);
  return photos;
}

const thumbnails = new Map<string, Resource>();
export function cachedPhoto(id: string): Photo | undefined {
  return thumbnails.get(id);
}

export function remember(photo: Resource) {
  if (!photo.thumb) return;
  thumbnails.delete(photo.id);
  thumbnails.set(photo.id, photo);
  if (thumbnails.size > 384) thumbnails.delete(thumbnails.keys().next().value!);
}

export async function thumbnail(
  id: string,
  fresh?: Resource,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  let photo = fresh ?? thumbnails.get(id);
  if (!photo) [photo] = await run({ action: 'lookup', ids: [id] });
  if (!photo?.thumb || !photo.thumbSize) throw new Error('thumbnail');
  const key =
    photo.thumbChecksum &&
    createHash('sha256').update(photo.thumbChecksum).digest('hex');
  if (key && cache) {
    const row = cache
      .prepare('SELECT jpeg, used FROM thumbnails WHERE key=?')
      .get(key);
    if (row?.jpeg instanceof Uint8Array) {
      // Avoid a synchronous disk write for every image on every reload.
      if (Date.now() - Number(row.used) > 3600_000)
        cache
          .prepare('UPDATE thumbnails SET used=? WHERE key=?')
          .run(Date.now(), key);
      return new Uint8Array(row.jpeg);
    }
  }
  const res = await fetch(photo.thumb, {
    redirect: 'error',
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(20000)])
      : AbortSignal.timeout(20000),
  });
  if (!res.ok && !fresh && thumbnails.has(id)) {
    thumbnails.delete(id);
    return thumbnail(id, undefined, signal);
  }
  if (!res.ok || !res.body) throw new Error('thumbnail');
  const data = new Uint8Array(photo.thumbSize);
  let offset = 0;
  for await (const chunk of res.body) {
    data.set(chunk, offset);
    offset += chunk.length;
  }
  if (offset !== data.length || data[0] !== 255 || data[1] !== 216)
    throw new Error('thumbnail');
  if (key && cache) {
    // SQLite enforces the 1 GiB file limit. Reclaim the oldest entries in batches.
    const insert = cache.prepare(
      'INSERT OR REPLACE INTO thumbnails VALUES (?, ?, ?)',
    );
    try {
      insert.run(key, data, Date.now());
    } catch (error) {
      if ((error as { errcode?: number }).errcode === 13) {
        // SQLITE_FULL
        cache.exec(
          'DELETE FROM thumbnails WHERE rowid IN (SELECT rowid FROM thumbnails ORDER BY used LIMIT 128)',
        );
      }
    }
  }
  return data;
}
