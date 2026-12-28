import { getSecret } from 'astro:env/server';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { WebAuthnCredential } from '@simplewebauthn/server';
import type { APIContext } from 'astro';

const session = 'media_admin_session';
const challenge = 'media_admin_challenge';
const sessionSeconds = 60 * 60 * 24 * 7;

type StoredCredential = Omit<WebAuthnCredential, 'publicKey'> & {
  publicKey: string;
};

export function adminConfig() {
  const secret = getSecret('MEDIA_ADMIN_SESSION_SECRET');
  if (!secret || secret.length < 32) return;
  const origin =
    getSecret('MEDIA_ADMIN_ORIGIN') ||
    (import.meta.env.DEV ? 'http://localhost:4321' : 'https://wfeng.dev');
  try {
    const url = new URL(origin);
    if (
      origin !== url.origin ||
      (url.protocol !== 'https:' && url.hostname !== 'localhost')
    )
      return;
    const credentials: StoredCredential[] = JSON.parse(
      getSecret('MEDIA_ADMIN_PASSKEYS') || '[]',
    );
    if (
      !Array.isArray(credentials) ||
      credentials.some(
        (item) =>
          !item ||
          !/^[\w-]+$/.test(item.id) ||
          typeof item.id !== 'string' ||
          typeof item.publicKey !== 'string' ||
          !/^[\w-]+$/.test(item.publicKey) ||
          !Number.isSafeInteger(item.counter) ||
          item.counter < 0,
      )
    )
      return;
    return { secret, origin, rpID: url.hostname, credentials };
  } catch {
    return;
  }
}

function equal(a: string, b: string) {
  const hash = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(hash(a), hash(b));
}

function signature(name: string, value: string, secret: string) {
  return createHmac('sha256', secret)
    .update(name + ':' + value)
    .digest('base64url');
}

function write(
  context: APIContext,
  name: string,
  value: string,
  maxAge: number,
) {
  const config = adminConfig();
  if (!config) return;
  const payload = Buffer.from(
    JSON.stringify([Date.now() + maxAge * 1000, value]),
  ).toString('base64url');
  context.cookies.set(
    name,
    payload + '.' + signature(name, payload, config.secret),
    {
      httpOnly: true,
      sameSite: 'strict',
      secure: config.origin.startsWith('https:'),
      path: '/',
      maxAge,
    },
  );
}

function read(context: APIContext, name: string): string | undefined {
  const config = adminConfig();
  const value = context.cookies.get(name)?.value;
  if (!config || !value) return;
  const [payload, mac, extra] = value.split('.');
  if (
    !payload ||
    !mac ||
    extra !== undefined ||
    !equal(mac, signature(name, payload, config.secret))
  )
    return;
  const [expiry, data] = JSON.parse(
    Buffer.from(payload, 'base64url').toString(),
  );
  if (expiry > Date.now()) return data;
}

export function isTailnetDev({ request }: APIContext) {
  return import.meta.env.DEV && request.headers.get('x-tailnet-dev') === '1';
}

export function isAdmin(context: APIContext) {
  const id = read(context, session);
  return Boolean(
    id && adminConfig()?.credentials.some((credential) => credential.id === id),
  );
}

export function canEnroll(context: APIContext, candidate: unknown) {
  if (isAdmin(context)) return true;
  const key = getSecret('MEDIA_ADMIN_SETUP_KEY');
  return Boolean(
    adminConfig()?.credentials.length === 0 &&
      key &&
      key.length >= 24 &&
      typeof candidate === 'string' &&
      equal(candidate, key),
  );
}

export function canBootstrap() {
  return (getSecret('MEDIA_ADMIN_SETUP_KEY')?.length ?? 0) >= 24;
}

export function signIn(context: APIContext, id: string) {
  write(context, session, id, sessionSeconds);
}

export function signOut({ cookies }: APIContext) {
  cookies.delete(session, { path: '/' });
}

export function setChallenge(
  context: APIContext,
  purpose: string,
  value: string,
) {
  write(context, challenge, purpose + ':' + value, 180);
}

export function takeChallenge(context: APIContext, purpose: string) {
  const value = read(context, challenge);
  context.cookies.delete(challenge, { path: '/' });
  if (value?.startsWith(purpose + ':')) return value.slice(purpose.length + 1);
}

export function isSameOrigin({ request }: APIContext) {
  const origin = adminConfig()?.origin;
  return Boolean(origin && request.headers.get('origin') === origin);
}
