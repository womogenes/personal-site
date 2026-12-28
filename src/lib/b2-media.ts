import { getSecret } from 'astro:env/server';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  GetObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  isVideo,
  mediaType,
  previewFormat,
  previewRoot,
  projectRoot,
  projectFor,
  validProjectPath,
  validProject,
  type MediaObject,
  type PreviewFormat,
} from './media';

export const bucket = 'womogenes-media';
const backfillRoot = previewRoot + 'backfill/';

export function storage() {
  const region = getSecret('B2_REGION');
  let accessKeyId = getSecret('B2_APPLICATION_KEY_ID');
  let secretAccessKey = getSecret('B2_APPLICATION_KEY');
  if (import.meta.env.DEV && !accessKeyId && !secretAccessKey) {
    const directory = join(homedir(), '.config', 'backblaze');
    try {
      accessKeyId = readFileSync(join(directory, 'keyID'), 'utf8').trim();
      secretAccessKey = readFileSync(
        join(directory, 'applicationKey'),
        'utf8',
      ).trim();
    } catch {
      return;
    }
  }
  if (
    !region ||
    !/^[a-z]{2}-[a-z]+-\d+$/.test(region) ||
    !accessKeyId ||
    !secretAccessKey
  )
    return;
  const host = 's3.' + region + '.backblazeb2.com';
  return {
    host,
    credentials: { accessKeyId, secretAccessKey },
    client: new S3Client({
      region,
      endpoint: 'https://' + host,
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
      requestChecksumCalculation: 'WHEN_REQUIRED',
    }),
  };
}

function objectUrl(
  client: S3Client,
  host: string,
  key: string,
  isPublic: boolean,
) {
  if (isPublic) {
    const origin =
      getSecret('B2_MEDIA_CDN_ORIGIN')?.replace(/\/+$/, '') ||
      `https://${bucket}.${host}`;
    const path = key.split('/').map(encodeURIComponent).join('/');
    return `${origin}/${path}`;
  }
  return getSignedUrl(
    client,
    new GetObjectCommand({ Bucket: bucket, Key: key }),
    { expiresIn: 1800 },
  );
}

function fileStem(name: string) {
  return name
    .trim()
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function mediaKey(project: string, name: string, id: string) {
  const extension = name.split('.').pop()!.toLowerCase();
  const stem =
    fileStem(name.slice(0, -(extension.length + 1))).slice(0, 100) || 'media';
  return projectRoot + project + '/' + stem + '--' + id + '.' + extension;
}

export function previewKey(
  key: string,
  format: PreviewFormat,
  prefix = previewRoot,
) {
  return prefix + createHash('sha256').update(key).digest('hex') + '.' + format;
}

export function backfilledPreviewKey(key: string) {
  return previewKey(key, 'webp', backfillRoot);
}

export async function mediaObject(
  client: S3Client,
  host: string,
  key: string,
  size: number,
  modified: string,
  metadata?: Record<string, string>,
  backfilledThumbnail?: string,
): Promise<MediaObject> {
  const isPublic = getSecret('B2_MEDIA_PUBLIC') === 'true';
  const format = metadata?.preview;
  const thumbnail = previewFormat(format)
    ? previewKey(key, format)
    : backfilledThumbnail;
  const [url, thumbnailUrl] = await Promise.all([
    objectUrl(client, host, key, isPublic),
    thumbnail ? objectUrl(client, host, thumbnail, isPublic) : undefined,
  ]);
  const duration = Number(metadata?.duration);
  const revision = isPublic && metadata?.revision;
  const versioned = (src: string) =>
    revision ? src + '?v=' + encodeURIComponent(revision) : src;
  return {
    key,
    size,
    modified,
    revision: metadata?.revision,
    url: versioned(url),
    thumbnailUrl: thumbnailUrl && versioned(thumbnailUrl),
    publicUrl: isPublic ? url : undefined,
    duration:
      isVideo(key) && Number.isFinite(duration) && duration >= 0
        ? duration
        : undefined,
  };
}

export function safeObjectKey(key: unknown): key is string {
  if (
    typeof key !== 'string' ||
    !key.startsWith(projectRoot) ||
    key.startsWith(previewRoot)
  )
    return false;
  const segments = key.slice(projectRoot.length).split('/');
  return (
    segments.length >= 2 &&
    segments.every(validProject) &&
    Boolean(mediaType(key))
  );
}

type Storage = NonNullable<ReturnType<typeof storage>>;
type NativeStorage = { apiUrl: string; token: string; bucketId: string };
let nativeSession:
  | { key: string; expires: number; value: Promise<NativeStorage> }
  | undefined;

async function authorizeNative({
  accessKeyId,
  secretAccessKey,
}: Storage['credentials']): Promise<NativeStorage> {
  const response = await fetch(
    'https://api.backblazeb2.com/b2api/v4/b2_authorize_account',
    {
      headers: {
        Authorization:
          'Basic ' +
          Buffer.from(`${accessKeyId}:${secretAccessKey}`).toString('base64'),
      },
      signal: AbortSignal.timeout(10000),
      redirect: 'error',
    },
  );
  if (!response.ok) throw new Error('B2 authorization failed.');
  const {
    accountId,
    authorizationToken: token,
    apiInfo: { storageApi },
  } = await response.json();
  const { apiUrl, allowed } = storageApi;
  let bucketId = allowed.buckets?.find(
    (item: { name?: string }) => item.name === bucket,
  )?.id;
  if (!bucketId) {
    const url = new URL('/b2api/v4/b2_list_buckets', apiUrl);
    url.search = new URLSearchParams({
      accountId,
      bucketName: bucket,
    }).toString();
    const response = await fetch(url, {
      headers: { Authorization: token },
      signal: AbortSignal.timeout(10000),
      redirect: 'error',
    });
    if (!response.ok) throw new Error('B2 bucket lookup failed.');
    const { buckets } = await response.json();
    bucketId = buckets.find(
      (item: { bucketName: string }) => item.bucketName === bucket,
    )?.bucketId;
  }
  if (!bucketId) throw new Error('B2 media bucket missing.');
  return { apiUrl, token, bucketId };
}

function nativeStorage(credentials: Storage['credentials']) {
  if (
    nativeSession?.key === credentials.accessKeyId &&
    nativeSession.expires > Date.now()
  )
    return nativeSession.value;
  const value = authorizeNative(credentials).catch((error) => {
    if (nativeSession?.value === value) nativeSession = undefined;
    throw error;
  });
  nativeSession = {
    key: credentials.accessKeyId,
    expires: Date.now() + 60 * 60 * 1000,
    value,
  };
  return value;
}

const afterPreviewRoot = previewRoot.slice(0, -1) + '0';

export async function listProjects({ client }: Storage) {
  const names = new Set<string>();
  let cursor: string | undefined;
  let startAfter: string | undefined;
  do {
    const page = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: projectRoot,
        ContinuationToken: cursor,
        StartAfter: startAfter,
      }),
    );
    const objects = page.Contents ?? [];
    for (const { Key } of objects) {
      if (!Key || Key.startsWith(previewRoot)) continue;
      const parts = projectFor(Key).split('/');
      for (let depth = 1; depth <= parts.length; depth++) {
        const path = parts.slice(0, depth).join('/');
        if (!validProjectPath(path)) break;
        names.add(path);
      }
    }
    cursor = page.NextContinuationToken;
    startAfter =
      cursor && objects.at(-1)?.Key?.startsWith(previewRoot)
        ? afterPreviewRoot
        : undefined;
    if (startAfter) cursor = undefined;
  } while (cursor || startAfter);
  return [...names].sort();
}

type FileListing = {
  files: {
    fileName: string;
    contentLength: number;
    uploadTimestamp: number;
    fileInfo?: Record<string, string>;
  }[];
  nextFileName: string | null;
};

async function listBackfilledPreviews(client: S3Client) {
  const keys = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: backfillRoot,
        ContinuationToken: cursor,
      }),
    );
    for (const { Key } of page.Contents ?? []) {
      if (Key) keys.add(Key);
    }
    cursor = page.NextContinuationToken;
  } while (cursor);
  return keys;
}

export async function listMediaFiles(
  { credentials }: Pick<Storage, 'credentials'>,
  project?: string | null,
  cursor?: string,
  limit = 1000,
) {
  const session = nativeStorage(credentials);
  const { apiUrl, token, bucketId } = await session;
  const prefix = projectRoot + (project ? project + '/' : '');
  const url = new URL('/b2api/v4/b2_list_file_names', apiUrl);
  // '0' sorts immediately after '/', so this skips only the reserved directory.
  const skipPreviews = (name: string) =>
    name.startsWith(previewRoot) ? afterPreviewRoot : name;
  url.search = new URLSearchParams({
    bucketId,
    prefix,
    maxFileCount: String(limit),
    ...(cursor && { startFileName: skipPreviews(cursor) }),
  }).toString();
  const response = await fetch(url, {
    headers: { Authorization: token },
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
  });
  if (!response.ok) {
    if (response.status === 401 && nativeSession?.value === session)
      nativeSession = undefined;
    throw new Error('B2 media lookup failed.');
  }
  const { files, nextFileName }: FileListing = await response.json();
  return {
    files,
    nextFileName: nextFileName ? skipPreviews(nextFileName) : undefined,
  };
}

export async function listMedia(
  { client, host, credentials }: Storage,
  {
    project,
    cursor,
    after = -Infinity,
    before = Infinity,
  }: {
    project?: string | null;
    cursor?: string;
    after?: number;
    before?: number;
  } = {},
) {
  const { files, nextFileName } = await listMediaFiles(
    { credentials },
    project,
    cursor,
    100,
  );
  const entries = files
    .map((file) => ({
      ...file,
      uploadTimestamp: Number(file.fileInfo?.uploaded) || file.uploadTimestamp,
    }))
    .filter(
      ({ fileName, uploadTimestamp }) =>
        safeObjectKey(fileName) &&
        (!project || projectFor(fileName) === project) &&
        uploadTimestamp >= after &&
        uploadTimestamp < before,
    );
  const backfilled = entries.some(
    ({ fileName, fileInfo }) =>
      !isVideo(fileName) && !previewFormat(fileInfo?.preview),
  )
    ? await listBackfilledPreviews(client)
    : undefined;
  return {
    objects: await Promise.all(
      entries.map(({ fileName, contentLength, uploadTimestamp, fileInfo }) => {
        const thumbnail = backfilled && backfilledPreviewKey(fileName);
        return mediaObject(
          client,
          host,
          fileName,
          contentLength,
          new Date(uploadTimestamp).toISOString(),
          fileInfo,
          thumbnail && backfilled?.has(thumbnail) ? thumbnail : undefined,
        );
      }),
    ),
    cursor: nextFileName ?? undefined,
  };
}
