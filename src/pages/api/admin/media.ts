import type { APIRoute } from 'astro';
import {
  DeleteObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { isAdmin, isSameOrigin } from '@lib/admin-auth';
import {
  mediaType,
  isVideo,
  maxPreviewSize,
  maxUploadSize,
  projectRoot,
  previewFormat,
  previewTypes,
  validProject,
  validProjectPath,
} from '@lib/media';

import {
  backfilledPreviewKey,
  bucket,
  listMedia,
  listProjects,
  mediaObject,
  previewKey,
  safeObjectKey,
  storage,
} from '@lib/b2-media';

export const prerender = false;

function fileStem(name: string) {
  return name
    .trim()
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function json(value: unknown, status = 200) {
  return Response.json(value, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

export const ALL: APIRoute = async (context) => {
  if (!isAdmin(context))
    return json({ error: 'Sign in to manage media.' }, 401);
  const { request, url } = context;
  if (request.method !== 'GET' && !isSameOrigin(context))
    return json({ error: 'Request origin rejected.' }, 403);
  const b2 = storage();
  if (!b2)
    return json(
      {
        error:
          'Backblaze credentials and region need to be configured on the server.',
      },
      503,
    );
  const { client, host } = b2;

  try {
    if (request.method === 'GET') {
      const project = url.searchParams.get('project');
      const cursor = url.searchParams.get('cursor') || undefined;
      if (project !== null && !validProjectPath(project))
        return json({ error: 'Invalid project.' }, 400);
      if (project === null && !url.searchParams.has('library')) {
        return json(await listProjects(b2));
      }
      const start = url.searchParams.get('start');
      const end = url.searchParams.get('end');
      const after = start ? Date.parse(start) : -Infinity;
      const before = end ? Date.parse(end) : Infinity;
      if (Number.isNaN(after) || Number.isNaN(before) || after >= before) {
        return json({ error: 'Invalid date range.' }, 400);
      }
      return json(await listMedia(b2, { project, cursor, after, before }));
    }

    if (!['POST', 'DELETE'].includes(request.method))
      return json({ error: 'Method not allowed.' }, 405);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object')
      return json({ error: 'Invalid request.' }, 400);

    if (request.method === 'DELETE') {
      if (!safeObjectKey(body.key))
        return json({ error: 'Invalid media key.' }, 400);
      const original = { Bucket: bucket, Key: body.key };
      const head = (Key: string) =>
        client
          .send(new HeadObjectCommand({ Bucket: bucket, Key }))
          .catch((error) => {
            if (error.$metadata?.httpStatusCode !== 404) throw error;
          });
      const object = await head(body.key);
      if (!object) return json({ removed: true });
      const format = object.Metadata?.preview;
      const backfilled = !isVideo(body.key) && backfilledPreviewKey(body.key);
      const thumbnail = previewFormat(format)
        ? previewKey(body.key, format)
        : backfilled && (await head(backfilled))
          ? backfilled
          : undefined;
      if (thumbnail) {
        await client.send(
          new DeleteObjectCommand({ Bucket: bucket, Key: thumbnail }),
        );
      }
      await client.send(new DeleteObjectCommand(original));
      return json({ removed: true });
    }

    if (body.action === 'create') {
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const parent = body.parent ?? '';
      const project = parent ? `${parent}/${name}` : name;
      if (
        !validProject(name) ||
        name.length > 80 ||
        (parent !== '' && !validProjectPath(parent)) ||
        !validProjectPath(project)
      )
        return json(
          {
            error: 'Use a folder name of up to 80 characters without slashes.',
          },
          400,
        );
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: projectRoot + project + '/.bzEmpty',
          Body: '',
        }),
      );
      return json({ project });
    }

    const { project, name, size, id, preview, duration } = body;
    if (
      body.action !== 'sign' ||
      !validProjectPath(project) ||
      typeof name !== 'string' ||
      typeof id !== 'string' ||
      !/^[0-9a-f]{16}$/.test(id) ||
      !Number.isSafeInteger(size) ||
      size <= 0 ||
      size > maxUploadSize(name)
    ) {
      return json(
        {
          error:
            'Choose a project and keep images under 100 MiB and videos under 1 GiB.',
        },
        400,
      );
    }
    const contentType = mediaType(name);
    if (!contentType)
      return json({ error: 'This file format is unsupported.' }, 400);
    if (
      preview !== undefined &&
      (!previewFormat(preview?.format) ||
        !Number.isSafeInteger(preview.size) ||
        preview.size <= 0 ||
        preview.size > maxPreviewSize)
    ) {
      return json({ error: 'Invalid media thumbnail.' }, 400);
    }
    if (
      duration !== undefined &&
      (!isVideo(name) ||
        !Number.isFinite(duration) ||
        duration < 0 ||
        duration > Number.MAX_SAFE_INTEGER)
    ) {
      return json({ error: 'Invalid video duration.' }, 400);
    }
    const extension = name.split('.').pop()!.toLowerCase();
    const stem =
      fileStem(name.slice(0, -(extension.length + 1))).slice(0, 100) || 'media';
    const key =
      projectRoot + project + '/' + stem + '--' + id + '.' + extension;
    const metadata: Record<string, string> = {};
    const format = preview?.format;
    if (previewFormat(format)) metadata.preview = format;
    if (duration !== undefined) metadata.duration = String(duration);
    const signUpload = (
      Key: string,
      ContentType: string,
      ContentLength: number,
      Metadata?: Record<string, string>,
    ) =>
      getSignedUrl(
        client,
        new PutObjectCommand({
          Bucket: bucket,
          Key,
          ContentType,
          ContentLength,
          Metadata,
        }),
        {
          expiresIn: 600,
          signableHeaders: new Set(['content-type', 'content-length']),
        },
      );
    const [uploadUrl, previewUploadUrl, object] = await Promise.all([
      signUpload(key, contentType, size, metadata),
      previewFormat(format)
        ? signUpload(
            previewKey(key, format),
            previewTypes[format],
            preview.size,
          )
        : undefined,
      mediaObject(client, host, key, size, new Date().toISOString(), metadata),
    ]);
    return json({
      uploadUrl,
      previewUploadUrl,
      contentType,
      object,
    });
  } catch {
    return json(
      {
        error:
          'Backblaze could not complete the request. Check the bucket connection and try again.',
      },
      502,
    );
  }
};
