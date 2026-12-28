# Media admin

- Use the existing shadcn components and Tailwind utilities. Keep theme tokens and
  global defaults in `src/styles/global.css`.
- Keep the same fields and order on desktop and mobile. Reserve space for loading
  states and changing button labels.
- Keep B2 credentials on the server. Upload directly with signed URLs. Store media
  under `womogenes-media/projects/v1/<folder-path>/` and reserve `.previews/`
  for thumbnails and video posters.

## Setup

Run `npm run dev` and open `http://localhost:4321/admin`. When `tailscale0` is
available, `http://<tailscale-ip>:4321/admin` gives anyone who can reach it
direct access to the real bucket during development. Production defaults to
`https://wfeng.dev`. Set `MEDIA_ADMIN_ORIGIN` for other origins.

Set server variables in the ignored `.env` or Vercel.

- Set `B2_REGION=us-west-004`, `B2_MEDIA_PUBLIC=true`, and
  `B2_MEDIA_CDN_ORIGIN=https://media.wfeng.dev`.
- Set `B2_APPLICATION_KEY_ID` and `B2_APPLICATION_KEY`. Development also reads
  `~/.config/backblaze/keyID` and `applicationKey` when both variables are absent.
  Scope the key to list, read, write, and delete under `projects/v1/`. Allow
  `PUT` from the admin origin in B2 CORS with `content-type` and `content-length`.
- Generate `MEDIA_ADMIN_SESSION_SECRET` with `openssl rand -hex 32`. For first
  enrollment, generate a separate `MEDIA_ADMIN_SETUP_KEY` the same way.
- Register a passkey at `/admin` on each hostname. Save the exported JSON array
  as `MEDIA_ADMIN_PASSKEYS`, remove the setup key, and restart or redeploy.
  After **Add passkey**, replace the array with the updated export.

## iCloud import

`/admin/experimental-icloud-transfer/` runs on localhost during development.
Sign in to the admin first. The first request builds the Go helper in
`src/icloud/rclone`. It uses the existing `icloud:` rclone session. To renew it,
run `rclone config reconnect icloud:` locally and retry. Transfers go to the
public bucket. Keep the dev server running until the queue finishes. The
thumbnail cache in `~/.cache/personal-site/icloud/` is capped at 1 GiB.
HEIC imports use ImageMagick with HEIF support. Store the JPEG in the project
folder and preserve the iCloud hash in its filename and metadata.

## Style

- Use stock shadcn components everywhere possible. Do not modify style.
- No extra CSS stylesheets. Use tailwind everywhere. If you strongly feel that using one would improve the minimality of the project, ask the user.
- No need to test on Chromium. Prioritize Zen / Firefox.
