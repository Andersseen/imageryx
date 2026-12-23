# @imageryx/processing-worker

Cloudflare Queue consumer for image processing jobs, plus a health endpoint.

It is an adapter: it turns a Queue batch into calls to
[`@imageryx/processing-core`](../../packages/processing-core), and the
Worker's bindings into the storage, database and transformation providers
that package needs. Job handling, retry decisions and idempotency live
there, shared with [`apps/self-hosted`](../self-hosted).

| Surface                                      | Description                                                                   |
| -------------------------------------------- | ----------------------------------------------------------------------------- |
| `GET /health`                                | Liveness check — service, status, environment, version, timestamp             |
| Queue consumer (`imageryx-processing-queue`) | Runs the job a `{ jobId }` message refers to, then acknowledges or retries it |

## Local development

```bash
pnpm --filter @imageryx/processing-worker dev   # http://localhost:8789
```

`wrangler dev` simulates the Queue locally, so the consumer runs without a
Cloudflare account or a deployed queue.
