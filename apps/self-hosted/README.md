# @imageryx/self-hosted

The Imageryx backend as one Node process: the same routes and processing
pipeline as the Cloudflare Workers, on SQLite, local disk, Sharp, and Encore
Pub/Sub. See [ARCHITECTURE.md](../../ARCHITECTURE.md#self-hosted-processing-encore-pubsub)
for how it fits together and why Encore is there.

> **Not production-ready.** There is no authentication, so it listens on
> loopback only by default. Messaging and restart recovery are tested (see
> below); see [Not supported yet](#not-supported-yet) for what is missing.

## Run it

Works on Linux and macOS, arm64 and x64. You need Node 22, Docker, and the
Encore CLI, whose version must match the SDK's:

```bash
curl -fsSL https://encore.dev/install.sh | bash -s -- 2.0.6
export PATH="$HOME/.encore/bin:$PATH"
```

The CLI is needed because it carries the SDK's native runtime. No Encore
account, login or platform is involved.

From the repo root:

```bash
pnpm install
pnpm broker:self-hosted       # NSQ, in Docker
pnpm db:migrate:self-hosted
pnpm dev:self-hosted          # http://localhost:8790, restarts on changes
```

Upload an image and get it back as a 320×320 WebP (uses `jq`):

```bash
API=http://localhost:8790
PROJECT=$(curl -s $API/v1/projects -H 'content-type: application/json' \
  -d '{"name":"Local","slug":"local"}' | jq -r .id)
PRESET=$(curl -s $API/v1/presets -H 'content-type: application/json' -d '{
  "projectId":"'$PROJECT'","name":"Thumb","slug":"thumb","outputFormat":"webp",
  "operations":[{"type":"resize","width":320,"height":320,"fit":"cover"}]}' | jq -r .id)
ASSET=$(curl -s $API/v1/assets/upload -F projectId=$PROJECT -F visibility=public \
  -F 'file=@apps/self-hosted/test/fixtures/quadrants.jpg;type=image/jpeg' | jq -r .asset.id)
sleep 1   # metadata inspection runs in the background
curl -s $API/v1/assets/$ASSET/variants -H 'content-type: application/json' \
  -d '{"presetId":"'$PRESET'"}' | jq .processingJobId
sleep 1
curl -s $API/delivery/local/assets/quadrants/p/thumb -o thumb.webp
```

`encore run`, from this directory, also works. It uses a broker built into
the CLI instead of NSQ and adds a dashboard with traces. Its queue lives in
memory, so use NSQ to test anything about restarts.

## Test it

```bash
pnpm test:self-hosted       # no Docker or Encore needed
pnpm test:self-hosted:e2e   # the real process, Encore Pub/Sub and nsqd; about 95 seconds
```

The second starts its own broker on free ports. It checks, against real
SQLite, files, and decoded pixels: a successful transform, a rejected upload,
a corrupt image, duplicate and malformed messages, redelivery after a
transient failure, `kill -9` in the middle of a job, the broker being down
while work is accepted and across a restart, and clean shutdown.

## Configuration

Environment variables, listed with their defaults in
[.env.example](.env.example). Nothing is required.

`ENCORE_INFRA_CONFIG_PATH` selects the broker, using Encore's
[infrastructure configuration](https://encore.dev/docs/self-host/configure-infra).
[infra/local.json](infra/local.json) expects nsqd on `127.0.0.1:4150`, and
[infra/compose.json](infra/compose.json) on `nsqd:4150`. SDK 2.0.6 can also
use AWS SNS/SQS and GCP Pub/Sub; neither has been tried with Imageryx.

## In a container

There is no Dockerfile yet (ROADMAP.md, Phase D), and `encore build docker`
cannot build this app, because it runs `npm install`, which rejects pnpm's
`workspace:` dependencies. Running it in a plain `node:22-trixie-slim`
container on arm64 was tried by hand and works, without the Encore CLI,
given:

- glibc 2.38 or newer, so Debian 13 (`trixie`) rather than 12;
- the `ca-certificates` package. **Without it jobs silently stay `queued`**:
  the API works, but Encore's subscription crashes at startup;
- `encore-runtime.node` for the image's platform, from a CLI install, with
  `ENCORE_RUNTIME_LIB` pointing at it;
- `HOST=0.0.0.0`, behind something that authenticates;
- volumes for `DATABASE_PATH` and `LOCAL_STORAGE_PATH`, and for nsqd's
  `/data`. Run nsqd with `--mem-queue-size=0`, as
  [infra/compose.yaml](infra/compose.yaml) does.

It used about 130 MB of memory when idle.

## Not supported yet

- Authentication, and the dashboard against this backend.
- Any operation other than `resize`, and any output other than WebP (or SVG
  for SVG). Such presets are refused with 422, never simulated. That includes
  the "Web Optimized" and "Download High" system presets.
- Animated images: only the first frame is used.
- `/v1/tags`, `/v1/stats`, `/v1/api-keys`, and signed downloads (501), so
  private assets cannot be downloaded.
- More than one process per database.
- A job waiting for a retry when nsqd is killed stays `failed`. Retry it with
  `POST /v1/processing-jobs/:id/retry`.
