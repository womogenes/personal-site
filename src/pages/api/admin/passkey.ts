import type { APIRoute } from 'astro';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import {
  adminConfig,
  canEnroll,
  isSameOrigin,
  setChallenge,
  signIn,
  takeChallenge,
} from '@lib/admin-auth';

export const prerender = false;

function json(value: unknown, status = 200) {
  return Response.json(value, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

export const POST: APIRoute = async (context) => {
  const config = adminConfig();
  if (!config)
    return json({ error: 'Media admin needs to be configured.' }, 503);
  if (!isSameOrigin(context))
    return json({ error: 'Open the admin on ' + config.origin + '.' }, 403);
  const body = await context.request.json().catch(() => null);
  const { rpID, origin, credentials } = config;
  const allowed = credentials.map(({ id, transports }) => ({ id, transports }));

  try {
    switch (body?.action) {
      case 'register-options': {
        if (!canEnroll(context, body.setupKey))
          return json({ error: 'Enrollment is locked.' }, 403);
        const options = await generateRegistrationOptions({
          rpName: 'William Y. Feng · Media',
          rpID,
          userID: new TextEncoder().encode('media-admin'),
          userName: 'media-admin',
          attestationType: 'none',
          authenticatorSelection: {
            residentKey: 'required',
            userVerification: 'required',
          },
          excludeCredentials: allowed,
        });
        setChallenge(context, 'register', options.challenge);
        return json(options);
      }
      case 'register-verify': {
        if (!canEnroll(context, body.setupKey))
          return json({ error: 'Enrollment is locked.' }, 403);
        const expectedChallenge = takeChallenge(context, 'register');
        if (!expectedChallenge)
          return json({ error: 'Enrollment expired. Try again.' }, 400);
        const result = await verifyRegistrationResponse({
          response: body.response,
          expectedChallenge,
          expectedOrigin: origin,
          expectedRPID: rpID,
          requireUserVerification: true,
        });
        if (!result.verified)
          return json({ error: 'Could not verify the new passkey.' }, 400);
        const { credential } = result.registrationInfo;
        return json([
          ...credentials,
          {
            ...credential,
            publicKey: Buffer.from(credential.publicKey).toString('base64url'),
          },
        ]);
      }
      case 'login-options': {
        if (!credentials.length)
          return json({ error: 'Register a passkey first.' }, 400);
        const options = await generateAuthenticationOptions({
          rpID,
          allowCredentials: allowed,
          userVerification: 'required',
        });
        setChallenge(context, 'login', options.challenge);
        return json(options);
      }
      case 'login-verify': {
        const expectedChallenge = takeChallenge(context, 'login');
        const stored = credentials.find(({ id }) => id === body.response?.id);
        if (!expectedChallenge || !stored)
          return json(
            { error: 'Sign-in expired or passkey was not recognized.' },
            401,
          );
        const result = await verifyAuthenticationResponse({
          response: body.response,
          expectedChallenge,
          expectedOrigin: origin,
          expectedRPID: rpID,
          requireUserVerification: true,
          credential: {
            ...stored,
            publicKey: Uint8Array.from(
              Buffer.from(stored.publicKey, 'base64url'),
            ),
          },
        });
        if (!result.verified)
          return json({ error: 'Could not verify the passkey.' }, 401);
        signIn(context, stored.id);
        return json({ signedIn: true });
      }
      default:
        return json({ error: 'Invalid passkey request.' }, 400);
    }
  } catch {
    return json(
      { error: 'Could not complete the passkey request. Try again.' },
      400,
    );
  }
};
