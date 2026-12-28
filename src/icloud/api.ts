import type { APIRoute } from 'astro';
import { isAdmin, isSameOrigin } from '@lib/admin-auth';
import { storage } from '@lib/b2-media';
import { isVideo, mediaType, validProjectPath } from '@lib/media';
import { photoPage, remember, run, thumbnail } from './bridge';
import { enqueue, imported, snapshot } from './queue';

export const prerender = false;
const headers = {
  'Cache-Control': 'private, no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
};
function json(value: unknown, status = 200) {
  return Response.json(value, { status, headers });
}

export const ALL: APIRoute = async (context) => {
  const { request, url } = context;
  if (
    !import.meta.env.DEV ||
    url.hostname !== 'localhost' ||
    !['127.0.0.1', '::1'].includes(context.clientAddress)
  )
    return new Response(null, { status: 404 });
  if (!isAdmin(context))
    return json({ error: 'Sign in again at /admin.' }, 401);
  if (request.method === 'GET') {
    const video = url.searchParams.get('video');
    const id = video ?? url.searchParams.get('thumbnail');
    if (!id || id.length > 256) return new Response(null, { status: 400 });
    try {
      if (video) {
        const [item] = await run({ action: 'lookup', ids: [id] });
        if (!item?.video || !isVideo(item.name))
          return new Response(null, { status: 404 });
        const range = request.headers.get('range');
        const upstream = await fetch(item.video, {
          redirect: 'error',
          signal: request.signal,
          headers: range ? { Range: range } : {},
        });
        const info = new Headers(headers);
        for (const name of [
          'content-type',
          'content-length',
          'content-range',
          'accept-ranges',
        ]) {
          const value = upstream.headers.get(name);
          if (value) info.set(name, value);
        }
        return new Response(upstream.body, {
          status: upstream.status,
          headers: info,
        });
      }
      return new Response(await thumbnail(id, undefined, request.signal), {
        headers: { ...headers, 'Content-Type': 'image/jpeg' },
      });
    } catch {
      return new Response(null, { status: 502, headers });
    }
  }
  if (request.method !== 'POST' || !isSameOrigin(context))
    return new Response(null, { status: 403 });
  const body = await request.json().catch(() => null);
  if (!body) return json({ error: 'Invalid request.' }, 400);
  try {
    if (body.action === 'count') return json(await run({ action: 'count' }));
    if (body.action === 'jobs') return json(snapshot());
    if (body.action === 'page') {
      const { rank } = body;
      if (!Number.isSafeInteger(rank) || rank < 0)
        return json({ error: 'Invalid page.' }, 400);
      const photos = await photoPage(rank);
      const items = photos.flatMap((photo, index) => {
        if (!mediaType(photo.name)) return [];
        remember(photo);
        const { id, name, size, date } = photo;
        return [
          {
            id,
            name,
            size,
            date,
            rank: rank + index,
            thumbnail: Boolean(photo.thumb),
            duration: isVideo(name) ? photo.duration : undefined,
          },
        ];
      });
      return json({ items });
    }
    const store = storage();
    if (!store) return json({ error: 'Configure Backblaze.' }, 503);
    const { project, ids } = body;
    if (
      !Array.isArray(ids) ||
      ids.length > 1000 ||
      !ids.every(
        (id) => typeof id === 'string' && id.length > 0 && id.length <= 256,
      )
    )
      return json({ error: 'Invalid selection.' }, 400);
    if (body.action === 'imported') {
      const matches = await imported(store, ids);
      return json(Array.from(matches, ([id, paths]) => [id, [...paths]]));
    }
    if (body.action === 'transfer' && validProjectPath(project)) {
      await enqueue(store, project, ids, body.durations);
      return json(snapshot());
    }
    return json({ error: 'Invalid request.' }, 400);
  } catch (error) {
    const reason = error instanceof Error ? error.message : '';
    if (reason === 'folder')
      return json({ error: 'Choose an existing project.' }, 400);
    return json(
      {
        error:
          reason === 'auth'
            ? 'Run rclone config reconnect icloud: in a terminal, then retry.'
            : reason === 'build'
              ? 'Could not build the iCloud helper. Check your Go installation.'
              : 'Could not load media. Retry or run rclone config reconnect icloud:.',
      },
      502,
    );
  }
};
