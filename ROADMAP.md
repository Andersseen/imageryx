# Roadmap

This roadmap tracks phases, not dates. Each phase is only started once the
previous one is complete and its definition of done is met.

## Phase 1 — Repository Foundation ✅

- Monorepo structure (pnpm + Turborepo), shared TypeScript/ESLint configs.
- `dashboard`, `api-worker`, `delivery-worker`, `processing-worker` all
  start locally and expose real `/health` endpoints.
- Dashboard shell (Analog + Angular 21, zoneless) with live service-status
  polling on the Overview page.
- Placeholder packages (`contracts`, `database`, `image-core`, `providers`,
  `sdk`, `angular`, `test-utils`) exist as stable import paths for later
  phases.
- Open-source repository scaffolding (this file, CI, issue templates).

No uploads, storage, transformation, or database logic exists yet.

## Phase 2 — Domain, Persistence and Provider Foundations ✅

- `@imageryx/contracts` gets full domain schemas (projects, folders,
  assets, presets, variants, processing jobs) as Zod schemas + inferred
  types, organized by domain.
- `@imageryx/image-core` implements provider-independent domain logic:
  filename/logical-path normalization, MIME/signature validation,
  checksums, preset normalization + hashing, transformation-chain
  validation, and pure provider selection — no decode/resize/encode yet.
- `@imageryx/database` gets a real D1 schema, migrations, and repository
  classes (projects, folders, assets, tags, presets, variants, processing
  jobs, asset activity), tested against a real D1-compatible SQLite
  database, not mocks.
- `@imageryx/providers` gets a real `LocalStorageProvider` (filesystem),
  an `R2StorageProvider` structurally ready but making no real request,
  a deterministic `MockTransformationProvider`, and parameter-mapping-only
  `CloudflareImagesProvider` / `CloudinaryProvider` adapters.
- `api-worker` gains a D1 binding and `/v1/diagnostics/*` routes reporting
  real local domain/database/provider/seed state.
- `pnpm setup:local` prepares local storage, migrates, and seeds two
  projects, their folders/tags/system-presets, and a handful of generated
  SVG fixture assets — no committed binaries, no Cloudflare/Cloudinary
  account required for any command in this phase.

Still no upload API, delivery flow, real transformation pipeline, SDK, or
functional dashboard beyond Phase 1's Overview page — see context.md for
the exact Phase 3 starting point.

## Phase 3 — Functional Backend and Delivery Flow ✅

- `api-worker` gains real multipart upload routes (22-step validation and
  consistency flow), full CRUD for projects/folders/tags/presets/assets,
  idempotent variant-generation requests, processing-job list/retry/cancel,
  and an aggregate `/v1/stats` route — all behind Bearer auth on every
  `/v1/*` route.
- `processing-worker`'s Queue consumer runs two real job handlers:
  `inspect-metadata` (real per-format dimension/alpha parsing —
  PNG/JPEG/GIF/WebP/SVG; AVIF reports `null` with a warning, never a
  fabricated value — plus deterministic placeholder generation) and
  `generate-variant` (renders a real, visibly-labeled "Simulated
  transformation" SVG and persists it through `StorageProvider` when
  requested) — using `@imageryx/database`'s processing-job repository and
  the provider registry from Phase 2. Real local Cloudflare Queue delivery
  across separate `wrangler dev` processes, confirmed working via live
  testing.
- `delivery-worker` serves real originals and ready variants, cache-first,
  with correct ETag/Cache-Control/nosniff headers, visibility enforcement,
  and HMAC-signed time-limited private download tokens — replacing
  `/preview-placeholder`.
- `@imageryx/sdk` ships as a real, tested, framework-independent client;
  `@imageryx/angular` ships a real, tested `<imgyx-image>` component.
- The dashboard gains one dev-only `/dev-flow` route exercising the whole
  pipeline through a server-side proxy that keeps the API key out of
  browser code — no other dashboard route changes.
- All of the above runs **locally with zero Cloudflare or Cloudinary
  credentials**: local storage is a Miniflare-simulated R2 bucket shared
  across all three Workers via a common `--persist-to` directory, local
  Queues are real Cloudflare Queues simulated the same way, and
  transformation is the deterministic mock provider. The Cloudflare Images
  and Cloudinary adapters remain mapping-only — `transform()` still always
  throws; no real network call to either happens in this phase.

See context.md's "Phase 3 decisions and limitations" for the full detail,
including known gaps (AVIF dimension detection, folder-move not cascading
to descendant asset paths, project/folder/preset activity as logs rather
than rows, in-memory job-list pagination) and the exact Phase 4 starting
point.

Phase 4 is split in two. 4A builds the dashboard foundation every other
screen sits on; 4B builds the asset workspace and the remaining routes on
top of it.

## Phase 4A — Dashboard Foundation ✅

- **`/library` is real**: asset grid and table views, search, folder / tag
  / status / visibility / deleted filters, sorting, pagination, soft
  delete and restore — every dimension of the view encoded in the URL, so
  a filtered library is a shareable link that survives reload and the Back
  button.
- **`/projects` is real**: project list with live aggregate counts,
  create/edit/delete, plus folder and tag management for the selected
  project. The dashboard never sends `cascade=true`; a project that still
  holds assets is refused by the API and that refusal is surfaced, not
  worked around.
- **The topbar's three Phase 1 placeholders are now functional**: project
  switcher (with a persisted selection), asset search, and a real multi-file
  upload dialog that follows each file through upload → processing → ready.
- A shared dashboard data layer — normalized API errors, an async store
  that distinguishes first load from refresh and drops superseded
  responses, formatters, and a root project context.
- Real component tests (Angular TestBed, zoneless, jsdom) and a Playwright
  end-to-end suite that drives a real browser against a real api-worker,
  D1 and R2 — added from scratch; `pnpm test:e2e` did not exist before.
- Two real bugs fixed on the way: `@imageryx/sdk` could not accept the
  relative `baseUrl` the dashboard configures (so every dashboard API call
  — including Phase 3's `/dev-flow` — threw), and the toast component
  chosen for notifications rendered nothing. See context.md's "Phase 4A
  decisions and limitations".

`/presets`, `/processing`, `/api` and `/settings` remain deliberately
inert placeholders that name what they will do, rather than shipping
controls that do not work.

## Phase 4B — Asset Workspace and Remaining Routes ✅

- **`/library/:assetId` is real**: preview workspace, metadata, variant
  generation with scoped per-variant polling, an honestly-labeled
  before/after comparison, delivery URLs and snippets (HTML, responsive
  HTML, Angular, SDK), signed downloads created only on click, a
  human-readable activity timeline, and asset settings with dirty-state
  tracking. Library asset cards now link into it (closing the "cards are
  not links" limitation Phase 4A deliberately left open).
- **`/presets`, `/presets/new`, `/presets/:presetId` are real**: system vs.
  custom preset list, and one shared editor (resize/crop/output/effects)
  with a provider-compatibility panel backed by the real
  `@imageryx/providers` capability check and a real preset-preview call.
- **`/processing`, `/processing/:jobId` are real**: a filtered job list
  and per-job detail, both polling only the specific rows/job actually
  visible — never the whole list on a timer — with retry/cancel wired to
  the real state-transition rules.
- **`/api` is real**: live service health, a masked (never complete) API
  key, and copyable cURL/SDK/Angular/HTML examples generated from the real
  SDK against the selected project.
- **`/settings` is real**: the same live configuration `/api` reports,
  entirely read-only — there is no settings-mutation endpoint yet.
- Two real routing bugs fixed on the way: a same-named list-page-file +
  detail-folder pair silently nests the detail route as an unrenderable
  Angular Router child (affected every list+detail pair this phase added),
  and the new `/api` page collided with the dev-only proxy's own `/api`
  prefix. See context.md's "Phase 4B decisions and limitations" for the
  full mechanism and fix — required reading before adding another dynamic
  route.

Project/folder/preset-scoped activity as real rows instead of structured
logs remains deferred. API key management moved into the Personal
Cloudflare Release work: database-backed keys can now be created/revoked,
with the old static `IMAGERYX_API_KEY` retained only as a bootstrap
fallback.

## Phase 5 — Production Hardening ✅

Narrower than earlier drafts of this phase described: hardens the
feature-complete base from Phases 1–4B rather than adding new product
surface. No multi-tenancy, user accounts, teams, or billing — see
"Explicit scope narrowing" in this phase's own planning notes (context.md).

- Production-config validation: all three Workers refuse to serve traffic
  if `APP_ENV=production` and a real secret still equals its committed
  local-dev default — closes the exact failure mode this repo found in
  itself (a plaintext secret briefly committed in `wrangler.jsonc`).
- Meaningful new test coverage, not padding: a real concurrency bug in
  variant generation, a real gap in `R2StorageProvider` (never tested
  against a real binding until now), a real upstream accessibility bug in
  `@voltui/components`'s label component — each found by writing the test,
  not assumed. Per-package coverage thresholds set at the actual measured
  baseline.
- CI completion: CodeQL, dependency review, an accessibility smoke job,
  Changesets (internal version planning for `@imageryx/sdk` /
  `@imageryx/angular`, not npm publishing yet), a manual per-app deploy
  workflow alongside the existing push-to-main one.
- Cloudflare deployment preparation: production secret/variable docs,
  remote D1/R2/Queue setup commands, deploy scripts, a non-destructive
  smoke-check script — prepared in this phase and since executed for real.

## Current — 0.1 Personal Production

The first real personal deployment. Version target: `0.1.0`.

- ✅ Authentication: DevAuth OIDC client registration, Authorization Code +
  PKCE, Imageryx-owned session, protected dashboard/proxy, local logout.
- ✅ Production infrastructure: real D1 (migrated by CI before every
  api-worker deploy), private R2 bucket, Queue producer/consumer, and all
  five apps deploying from `main` — verified green and serving live.
- ✅ Production verification tooling: `pnpm verify:production` exercises
  the real write path end-to-end (canary project → upload → metadata →
  Cloudinary variant → delivery → cleanup), gated behind
  `IMAGERYX_PRODUCTION_API_KEY` and a `workflow_dispatch` GitHub Actions
  workflow.
- ◻ Live transformation: Cloudinary provider active with `simulated: false`
  and transformed bytes persisted back to R2. Configured
  (`TRANSFORMATION_PROVIDER=cloudinary` plus real `CLOUDINARY_*` secrets on
  `processing-worker` production) — requires one interactive production
  run to confirm.
- ✅ Real Cloudflare Images provider, via the Workers Images Binding
  (`[images] binding = "IMAGES"`, `env.IMAGES.input(...).transform(...).output(...)`)
  — not the zone-based `cf.image`/`/cdn-cgi/image/` Image Resizing feature,
  which needs no zone/Pro plan and works directly on R2-fetched bytes. No
  metadata/EXIF control (confirmed against the real binding types — a real
  capability gap, not an oversight) and no manual pixel crop or grayscale,
  same as before. Billed as "Images Transformed": 5,000 free unique
  transforms/month, then $0.50/1,000. `[images]` binding is declared in both
  `api-worker` and `processing-worker` wrangler config (dev and production)
  but `TRANSFORMATION_PROVIDER` stays `cloudinary` in production — switching
  the primary provider is a deliberate follow-up decision, not automatic.
  ◻ still needs one interactive production run to confirm the live binding
  call, same as Cloudinary above.
- ✅ Real SVG optimization, via a new `BuiltinTransformationProvider` (real,
  local, deterministic — svgo's browser build, no network, no credentials).
  `selectTransformationProvider()` always routes `outputFormat: "svg"`
  presets to it regardless of the configured `TRANSFORMATION_PROVIDER`. Two
  new system presets ("Web Optimized", "SVG Optimized") and a D1 migration
  widening `presets.output_format`/`variants.provider` ship with this.
- ◻ Production verification: authenticated dashboard upload, queued
  processing, Cloudinary variant generation, original and variant served by
  Delivery Worker, private/signed delivery behavior checked. Requires a
  database-backed API key and one DevAuth login through a browser.

## Next — 0.2 Image Delivery Experience

- On-demand variant generation from the Delivery Worker (today a variant
  must already be `ready`; the delivery route never triggers processing).
- Richer delivery: responsive `srcset` generation, format negotiation
  (Accept header → WebP/AVIF), and image CDN features (focal-point crop,
  auto-quality).
- Preset-editor UI for building a custom `svgOptimize` preset interactively
  (today the operation exists and the two system presets use it, but the
  operation-builder form has no dedicated section for it — a custom preset
  needs `outputFormat: "svg"` selected with no operations, which falls back
  to the optimizer's own defaults rather than per-preset tuning).
- Evaluate switching a real deployment's primary `TRANSFORMATION_PROVIDER`
  from `cloudinary` to `cloudflare` now that the real Images Binding
  provider exists, to reduce Cloudinary usage/cost.

## Later

- 0.3 Browser Image Toolkit — client-side crop/rotate/annotate before
  upload.
- 0.4 Developer Experience — CLI, richer SDK snippets, webhook
  notifications on processing events.
- 0.5 Self-hosting — package-level distribution of the Workers/dashboard,
  a setup wizard, and a clean split between "this repo's own deployment"
  and "a deployment anyone can stand up." Staged, not one milestone —
  the overall self-host milestone is **not** complete after Phase A:

  ```text
  Self-hosting

  A — Runtime portability + SQLite       ✅
  B — Filesystem + Sharp + local jobs    ◐ (vertical slice done)
  C — S3-compatible storage
  D — Docker + auth + distribution
  ```

  **A (done):** `@imageryx/database`'s repositories run against a
  runtime-independent `DatabaseClient` (D1 or SQLite via Node's built-in
  `node:sqlite`), the same migrations apply to both, a shared D1/SQLite
  parity test suite proves equivalent behavior, and a minimal
  `apps/self-hosted` Node runtime boots real project CRUD through the same
  route `api-worker` uses in production.

  **B (in progress):** done — upload, background processing and delivery on
  local disk with Sharp (resize + WebP), jobs delivered by Encore Pub/Sub
  over NSQ, and recovery after a crash or broker outage, all through the
  `@imageryx/processing-core` pipeline the Cloudflare Worker uses. Left:
  - JPEG, PNG and AVIF output, and the `metadata`, `crop`, `rotate`, `flip`,
    `blur`, `sharpen`, `grayscale` and `background` operations. Until then
    the "Web Optimized" and "Download High" system presets are refused.
  - Animated GIF/WebP input (only the first frame is used today).
  - Signed downloads, `/v1/tags`, `/v1/stats` and `/v1/api-keys`.
  - Republishing a job whose retry message the broker lost; it stays
    visibly `failed` until retried through the API.

  **C (not started):** S3-compatible object storage.

  **D (not started):** authentication first, since nothing should be
  exposed without it; then the dashboard against a self-hosted backend, a
  Docker image, and a setup/distribution flow. What a container needs is
  already known — see `apps/self-hosted/README.md`.

## Future

- 1.0 stable API / SDK / Angular integration — npm-published packages,
  semver guarantees, and a public changelog.
- Optional managed hosting — a hosted, multi-tenant offering. Real
  authentication/authorization, per-tenant isolation, billing, and
  everything that implies.

## Out of scope for now

Multi-region storage replication and video/animated-format transformation
are not planned and will only be scoped if a future phase explicitly takes
them on.
