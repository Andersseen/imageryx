# @imageryx/processing-core

What happens when a processing job runs, independent of where. Used by the
Cloudflare Queue consumer (`apps/processing-worker`), `api-worker`'s
`inline-local` mode, and the Encore Pub/Sub consumer (`apps/self-hosted`).

| Export                    | Purpose                                                                                                   |
| ------------------------- | --------------------------------------------------------------------------------------------------------- |
| `ProcessingDeps`          | What a runtime injects: database, storage, a transformation provider factory, `maxAttempts`               |
| `consumeProcessingJob`    | Entry point for a broker consumer. Runs the job and answers `"ack"` or `"retry"`                          |
| `processJob`              | The same without the broker decision: claims the job atomically, runs its handler, records the outcome    |
| `runJobUntilSettled`      | Runs a job with its retries, for use without a broker                                                     |
| `ProcessingJobDispatcher` | Implemented by a runtime to put a job on its broker. Must reject if the broker did not accept the message |
| `recoverJobs`             | Requeues jobs whose process died and republishes queued ones. Only the self-hosted runtime calls it       |

Messages carry only a job ID; the job row is always re-read. Nothing here may
import a Worker binding, a Node built-in, or Encore.

```bash
pnpm --filter @imageryx/processing-core test   # real SQLite, files and Sharp
```
