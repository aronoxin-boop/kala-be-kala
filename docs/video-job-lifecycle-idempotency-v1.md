# Video processing job lifecycle and idempotency contract v1

## Scope

Implementation specification only. This document does not create database objects, enable video uploads, connect a worker to Supabase, or change either hosted project. The processor remains provider-neutral. Delivery is **at least once**: messages may be duplicated, workers may crash, and leases may expire during slow work. Correctness therefore depends on durable state, lease fencing, immutable object keys, and idempotent finalization—not an exactly-once claim.

## Durable job identity

Each request has an immutable job UUID, listing/uploader IDs, a private source object key plus source generation/version, a fixed worker profile/version, and a trusted-API-generated idempotency key derived from listing, source generation, and profile.

A unique constraint prevents duplicate logical requests. Repeating a request returns the existing job and status, not a second publishable derivative set. A changed source generation or worker profile is a distinct request. Source bytes are immutable while referenced by a job.

## State machine

Allowed states: `queued`, `processing`, `ready`, `retry_wait`, `failed`, `cancelled`.

Allowed transitions:

```text
queued      -> processing
retry_wait  -> processing
processing  -> ready
processing  -> retry_wait
processing  -> failed
queued      -> cancelled
retry_wait  -> cancelled
processing  -> cancelled (fenced administrative cancellation only)
```

Clients cannot update job state, attempt count, lease fields, output keys, or publication fields. Only trusted finalization may set `ready`.

## Atomic claim and lease fencing

Claiming is one short transaction: select one eligible queued/due-retry or expired-processing row ordered by availability and creation time with `FOR UPDATE SKIP LOCKED`; set processing, a fresh random lease token, lease expiry, claimed time, worker identity, and increment attempt count; return trusted job/source metadata.

The lease token is a fencing token. Heartbeat, retry, failure, and finalization must match job UUID and current token. A stale worker is rejected after reclaim. Heartbeat extends only an owned, unexpired lease; worker stops when renewal fails. Database time is authoritative. Lease duration and heartbeat interval must be selected from measured processing times.

## Idempotent derivative writes and finalization

Write private immutable job-scoped keys, e.g.:

- `video-derived/<job-uuid>/<profile>/normalized.mp4`
- `video-derived/<job-uuid>/<profile>/poster.webp`

Never use mutable listing-wide keys. Use create-only uploads where supported. The worker computes SHA-256 for normalized MP4 and sanitized poster. Persist both lowercase 64-character digests in the manifest. If a retry finds an object, the Storage adapter must read it and verify checksum, size, and profile metadata before reuse; mismatch is a hard conflict. A worker-supplied database hash is an attestation, not independent proof of remote Storage bytes.

Finalization is one fenced transaction: verify processing state, current token, and unexpired lease; verify trusted derivative keys and bounded metadata; upsert manifest under a unique job/profile constraint; mark ready, clear lease, attach manifest to listing; commit together. A crash after upload but before finalization leaves media invisible and recoverable. A lost queue acknowledgement after successful finalization causes redelivery to observe ready and exit without changing the manifest.

## Retry policy

- **Permanent**: unsupported container/codec/layout, policy limit, malformed media, invalid source reference. Mark failed without retry.
- **Transient**: worker shutdown, temporary storage/network failure, bounded resource exhaustion, retryable adapter failure. Move to retry_wait with capped exponential backoff and jitter.
- **Unknown**: retry only within a small attempt budget; then fail and alert.

Persist available_at, attempt_count, stable last_error_code, and a bounded diagnostic identifier. Do not rely only on in-memory timers or queue visibility timeouts. Never persist raw media, signed URLs, secrets, or unbounded stderr. Reclaiming an expired lease increments attempts and replaces the token, fencing out the former worker.

## Cleanup and reconciliation

A periodic privileged, idempotent cleanup/reconciliation task must remove abandoned local workdirs; enforce scratch quota; identify job-scoped objects whose job is not ready after lease/retry grace; verify ready manifests before cleanup; delete orphans only after a conservative grace and second DB check; retain source objects referenced by non-terminal jobs; and record/retry failed deletions. Storage deletion failure must not roll a valid ready job back to processing.

## Security requirements

- Queue tables and coordination functions live in the non-exposed `kala_private` schema; worker RPCs must not be created in `public`.
- Browser roles have no direct write access to queue, lease, or manifest internals.
- Worker uses narrowly scoped server credentials; no service-role or storage secret enters browser or media decoder.
- Privileged DB functions require a threat model, fixed search_path, explicit execute grants, and authorization checks. Prefer invoker rights; no public SECURITY DEFINER shortcut.
- A separate trusted adapter stages media and transfers outputs; decoder has no DB/storage credentials.
- Paths, buckets, FFmpeg args, and object keys are derived server-side, never accepted from clients.
- Rate-limit job creation and enforce per-user pending-job quotas.

## Required tests

1. Concurrent claimers never receive the same live lease.
2. Expired lease is reclaimed with a new token.
3. Stale token cannot heartbeat, retry, fail, or finalize.
4. Duplicate API request returns the same logical job.
5. Duplicate delivery after ready is a no-op.
6. Crash after derivative upload leaves media invisible and is recoverable.
7. Crash after finalization but before queue acknowledgement is idempotent.
8. Backoff is bounded; permanent errors do not retry; max attempts reaches failed.
9. Cleanup preserves source objects referenced by active jobs and derivatives referenced by ready manifests.
10. Concurrent cleanup is safe and repeatable.
11. RLS/GRANT tests deny browser access to internal state.
12. Integration tests exercise actual DB concurrency and private Storage semantics in isolated beta.

## Release gate

This contract is not evidence that a queue is implemented. Video stays disabled until there is a transactional claim/finalize adapter, production worker composition root, real poster sanitizer and private Storage adapter, lease/retry/cleanup integration tests, isolated staging run, security/advisor checks, backup/restore test, and browser upload/playback acceptance. Production remains untouched without explicit approval.
