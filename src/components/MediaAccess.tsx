import { useState, type FormEvent } from 'react';
import {
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { errorMessage, passkeyRequest } from '@lib/media-client';

type Enrollment = { message: string; credential?: string };

export function MediaAccess({
  signedIn,
  canEnroll,
  hasPasskeys,
  ready,
}: {
  signedIn: boolean;
  canEnroll: boolean;
  hasPasskeys: boolean;
  ready: boolean;
}) {
  const [panel, setPanel] = useState<Enrollment>();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  async function signIn() {
    setBusy(true);
    setStatus('Waiting for your passkey…');
    try {
      const optionsJSON =
        await passkeyRequest<PublicKeyCredentialRequestOptionsJSON>(
          'login-options',
        );
      await passkeyRequest('login-verify', {
        response: await startAuthentication({ optionsJSON }),
      });
      location.reload();
    } catch (error) {
      setStatus(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function register(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const setupKey = event
      ? new FormData(event.currentTarget).get('setupKey')
      : undefined;
    event?.currentTarget.reset();
    setPanel({ message: 'Waiting for your device…' });
    try {
      const optionsJSON =
        await passkeyRequest<PublicKeyCredentialCreationOptionsJSON>(
          'register-options',
          { setupKey },
        );
      const response = await startRegistration({ optionsJSON });
      const credentials = await passkeyRequest('register-verify', {
        setupKey,
        response,
      });
      setPanel({
        credential: JSON.stringify(credentials),
        message:
          'Save this JSON as MEDIA_ADMIN_PASSKEYS and restart the server.',
      });
    } catch (error) {
      setPanel({ message: errorMessage(error) });
    }
  }

  return (
    <>
      {signedIn ? (
        <form method="post" action="/admin" className="flex gap-1">
          <Button
            type="button"
            variant="ghost"
            disabled={!ready}
            onClick={() => void register()}
          >
            Add passkey
          </Button>
          <Button type="submit" variant="ghost">
            Sign out
          </Button>
        </form>
      ) : (
        <div className="max-w-sm">
          {hasPasskeys ? (
            <Button onClick={signIn} disabled={!ready || busy}>
              Sign in with a passkey
            </Button>
          ) : canEnroll ? (
            <form onSubmit={register} className="grid gap-2">
              <Label htmlFor="setup-key">One-time setup key</Label>
              <Input
                id="setup-key"
                name="setupKey"
                type="password"
                autoComplete="off"
                required
              />
              <Button
                disabled={!ready}
                type="submit"
                className="justify-self-center"
              >
                Register a passkey
              </Button>
            </form>
          ) : (
            <p>Media admin needs to be configured.</p>
          )}
          {status && (
            <p role="status" className="text-muted-foreground mt-2 text-sm">
              {status}
            </p>
          )}
        </div>
      )}
      <Dialog
        open={Boolean(panel)}
        onOpenChange={(open) => {
          if (!open) setPanel(undefined);
        }}
      >
        <DialogContent>
          <DialogTitle>Register a passkey</DialogTitle>
          <DialogDescription role="status">{panel?.message}</DialogDescription>
          {panel?.credential && (
            <div className="grid gap-2">
              <Label htmlFor="passkey-output">Credential JSON</Label>
              <Input
                id="passkey-output"
                value={panel.credential}
                readOnly
                onFocus={(event) => event.currentTarget.select()}
              />
              <Button
                variant="outline"
                className="justify-self-start"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(panel.credential!);
                    setPanel({ ...panel, message: 'Copied.' });
                  } catch {
                    document.getElementById('passkey-output')?.focus();
                  }
                }}
              >
                Copy credential
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
