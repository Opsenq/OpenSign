# eSign by Opsenq

Electronic signature platform for Opsenq utility tools: a white-labelled
deployment of OpenSign with external JWT authentication from
`utility.opsenq.com`.

## Architecture

One image, one container:

| Piece | Where it runs |
|---|---|
| React client (Vite) | built into `/app/client/build`, served by the internal Caddy edge |
| Parse Server + Express API | `/app/server`, listening on `127.0.0.1:8080` |
| MongoDB 7 | bundled `mongod`, listening on `127.0.0.1:27017`, data in `/data/db` |
| Caddy edge | listening on `${PORT:-3000}`; serves the client, `/api/*` -> API (`/api` stripped), `/health` -> API |
| LibreOffice | used by the server for DOCX -> PDF conversion |
| Persistent volume | `/data` (MongoDB, uploads, exports, server working files) |

There is **one root `Dockerfile`**. The old `Dockerfile.server`,
`Dockerfile.client`, `apps/*/Dockerfile`, `apps/mongo/Dockerfile` and
`apps/*/Dockerhubfile` files were removed so Blink's analyzer finds exactly one
Dockerfile, scores it, and uses it as-is.

## Environment

`cp .env.blink.example .env.blink` and edit it. Both `.env.blink` and
`.env.prod` are gitignored: **no secret is committed**. The old local
`.env.prod` is not in git and must not be committed or pasted wholesale into
Blink (its `PFX_BASE64` spans many lines).

Single-line `KEY=VALUE` entries needed for a working deployment:

| Variable | Value / notes |
|---|---|
| `MASTER_KEY` | Parse master key. Generate with `openssl rand -hex 32`. Required. |
| `APP_ID` | `esign`. The client is built with `VITE_APPID=esign`; keep them equal. |
| `EXTERNAL_AUTH_MODE` | `true` |
| `EXTERNAL_JWT_ALGORITHM` | `HS256` |
| `EXTERNAL_JWT_SECRET` | Must equal Utility's `OPENSIGN_JWT_SECRET`. Do not invent a different production value. For a local smoke test only: `openssl rand -base64 48 \| tr -d '\n'`. Required when external auth is on. |
| `EXTERNAL_JWT_ISSUER` | `https://utility.opsenq.com` |
| `EXTERNAL_JWT_AUDIENCE` | `esign` |
| `SMTP_ENABLE` | `true` (or `false` for a dry run) |
| `SMTP_HOST` / `SMTP_PORT` | e.g. `smtp.gmail.com` / `587` |
| `SMTP_USER_EMAIL` | From address, e.g. `noreply@opsenq.com` |
| `SMTP_USERNAME` | Mailbox used to authenticate; set it to the same address. The server reads this name for SMTP auth. |
| `SMTP_PASS` | Google app password (not the account password). |
| `PFX_BASE64` | Optional signing certificate: **one line**, no wrapping newlines. Convert with `base64 -w0 certificate.p12 \| tr -d '\n'`. |
| `PASS_PHRASE` | Optional passphrase for the P12/PFX above. |

Defaults the entrypoint applies when unset: `MONGODB_URI=mongodb://127.0.0.1:27017/esign`,
`USE_LOCAL=true`, `PARSE_MOUNT=/app`, `APP_ID=esign`, `NODE_ENV=production`,
`VITE_EXTERNAL_AUTH_MODE=$EXTERNAL_AUTH_MODE`,
`VITE_PARENT_APP_URL=https://utility.opsenq.com`,
`VITE_SUPPORT_URL=https://opsenq.com/support`.
To use DigitalOcean Spaces instead of `/data/files`, set `USE_LOCAL=false` and
the `DO_*` keys, or use a managed MongoDB by setting `MONGODB_URI` to its URI
(the bundled mongod is then not started).

### What Blink sets itself

- `PORT` — Blink's resolved app port (3000 for this image; the deploy form can
  override it). The edge binds this; the API stays on internal 8080.
- `BLINK_PUBLIC_ADDRESS` — the public domain, or the public IPv4 address.
  The entrypoint derives `HOST_URL`, `PUBLIC_URL` and
  `SERVER_URL=https://<host>/api/app` (http for IPv4, https for a domain)
  from it. Leave those three unset in the Blink form unless you need an
  override. `REACT_APP_SERVERURL` is set to `SERVER_URL` and written into
  `build/env.js` at container start.
- `/data` — mounted by Blink as `<app>-data` and kept across redeploys. Only
  this path persists; everything else is the image.

Do not set `MONGODB_URI` in Blink unless using a database outside the
container. `PFX_BASE64` must be one line; the old `.env.prod` value is not.

## Deploy on Blink

1. Create an app from the `Opsenq` branch (or a fork containing this branch).
2. Blink's analyzer should report the app as `apps/OpenSign` with port 3000.
   Because the root `Dockerfile` is now the only Dockerfile and scores 9/10,
   Blink keeps it (`USE_EXISTING`) instead of generating one. Its parts
   detection finds no MongoDB/website sidecars; that is expected — MongoDB is
   inside the container.
3. In the deploy form's environment variables, paste the single-line values
   from the table above (`MASTER_KEY`, `EXTERNAL_JWT_SECRET`, SMTP settings,
   and `PFX_BASE64`/`PASS_PHRASE` when certificate signing is needed). Leave
   `PORT`, `BLINK_PUBLIC_ADDRESS`, `HOST_URL`, `PUBLIC_URL`, `SERVER_URL`
   and `MONGODB_URI` out.
4. Deploy. The first request may take a little longer while MongoDB starts and
   the server connects; the container health check allows 120 seconds.

Notes and limits:

- **Size:** `t3.small` is the smallest sensible instance; `t3.medium` is
  recommended because MongoDB, LibreOffice and a redeploy that runs two app
  copies share the server. The image is large (LibreOffice + MongoDB + both
  Node apps), so allow sufficient disk.
- A redeploy starts the new container before the old one stops, and MongoDB
  allows one of them at a time. The new one serves the client and waits for the
  database, so the API is unavailable for a short while. Blink's check passes
  during that wait, so it does not prove that a new version's API starts: open
  eSign after a redeploy.
- Data written outside `/data` is lost on redeploy; MongoDB, uploads
  (`/data/files`), exports and server working files are all under `/data`.
- The app's own Caddy terminates TLS on Blink. The internal Caddy is HTTP-only
  on port 3000 and trusts private-range proxies.
- The entrypoint validates `MASTER_KEY` and the JWT secret/public key before
  starting. Missing secrets stop the container with a clear log message.
- Process-level details: the container starts as root only to prepare `/data`,
  then `mongod`, the API and Caddy run as the unprivileged `node` user.

## Local development with Docker Compose

```bash
cp .env.blink.example .env.blink   # edit MASTER_KEY, EXTERNAL_JWT_SECRET, SMTP
docker compose up -d --build       # or: make build
```

Open <http://localhost:3000>. The Compose file builds the same root
`Dockerfile`, mounts the `esign-data` volume at `/data`, and maps port 3000.
The entrypoint defaults the public URL to `http://localhost:3000` when no
`BLINK_PUBLIC_ADDRESS`/`HOST_URL` is set.

For frontend-only work outside Docker:

```bash
cd apps/OpenSign
npm install        # .npmrc sets legacy-peer-deps=true
npm run dev        # Vite dev server on :3000
```

The client's `start` script (`serve -s build -l tcp://0.0.0.0:3000`) is only
for running a local build, and states port 3000 explicitly so Blink's analyzer
detects the port even though the only Dockerfile is at the repository root.
Inside the image Caddy serves `build/` and nothing runs `npm start`.

## Authentication flow

1. A user clicks "eSign" on `utility.opsenq.com`.
2. Utility redirects to `https://<esign-host>/auth?token=<JWT>`.
3. The client calls `POST /api/auth/validate` with the JWT; the server verifies
   it with `EXTERNAL_JWT_SECRET`, provisions the Parse user and tenant, and
   returns a Parse session token.
4. Document and signing calls go to `/api/app/...`; `/api` is stripped before
   reaching the API, so Parse is mounted at `/app` and Express routes stay at
   `/auth/...`, `/file_upload`, `/decryptpdf`, and so on.

The client resolves the API base from `build/env.js` (`REACT_APP_SERVERURL`),
which is generated at container start. If it is empty the client falls back to
`window.location.origin + "/api/app"`.

### JWT format

```json
{
  "external_user_id": "user-123",
  "email": "user@example.com",
  "name": "John Doe",
  "iss": "https://utility.opsenq.com",
  "aud": "esign",
  "exp": 1234567890,
  "iat": 1234567890
}
```

## Security notes

- No tokens, passwords, API keys, database dumps or one-off database repair
  scripts are kept in the repository. `verify_jwt.py` (hard-coded JWT and
  `secret123`), `fix_db*.js`, `debug_open_permissions.js`,
  `update_secret.sh` and the committed `.env.local_dev`/`.env.example` were
  removed. If any of those values were ever used outside a throwaway local
  setup, rotate them (Utility JWT secret, SMTP app password, `MASTER_KEY`).
- `MASTER_KEY` and `EXTERNAL_JWT_SECRET` are read only from the environment.
  Blink stores them with the app's settings and does not print them in the UI.
- The internal Caddy, API and MongoDB have no published ports; only the edge
  on 3000 is exposed to Blink's proxy. Blink's edge holds TLS.
- MongoDB authentication is not enabled on the loopback-only bundled instance;
  the container network is the boundary, as with the old `esign-mongo`
  container on the private Compose network. If you need database auth, point
  `MONGODB_URI` at your own authenticated deployment.

## Support

- Email: support@opsenq.com
- Website: https://opsenq.com
