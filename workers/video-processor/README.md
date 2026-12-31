# Isolated video processor prototype

This directory contains a provider-neutral Node.js processing engine. It is not a deployed service and is not connected to Supabase, Storage, Auth, a job queue, or the listing UI.

## Runtime prerequisites

- Node.js 22 or later.
- FFmpeg and ffprobe installed in the isolated worker image.
- A trusted poster sanitizer supplied by the worker composition root. The engine deliberately refuses to run without one.
- A private, bounded working directory with sufficient temporary disk space.

Run the repository unit suite with `npm test`. The policy/orchestration tests use an injected process runner. The opt-in real integration tests generate synthetic MP4 and WebM (VP9/Opus) fixtures, transcode them with real FFmpeg, check normalized H.264/AAC output with FFprobe, decode the derivatives, verify silent-video handling, and exercise malformed and over-limit media rejection.

The CI workflow now builds a pinned-base container test harness and runs the tests inside a restricted container: no network, read-only root, non-root user, dropped capabilities, no-new-privileges, bounded memory/CPU/processes/file descriptors, and bounded tmpfs scratch space. See [the container isolation profile](../../docs/video-worker-container-isolation-v1.md). This is a hardened CI smoke test, not proof of a production sandbox or a byte-for-byte reproducible OS image.

## Current engine boundary

`processVideo` accepts a server-selected local source path and a UUID job identifier. It opens the source without following symlinks, checks its type and size, copies it through a bounded file-descriptor loop into a per-job private directory, then probes that isolated copy. It enforces extension/container-specific video codec and stream policy, duration/dimension/frame-rate limits, invokes FFmpeg with fixed argument arrays, re-probes the MP4 derivative, creates a poster frame, and requires a separately supplied sanitizer before returning paths. It calculates SHA-256 for the exact output and sanitized poster files. Cleanup accepts only the exact result object registered by the processor, verifies the complete four-file worker directory allowlist, rejects extra entries and symlinks, and never recursively removes a caller-selected directory. On failure it removes the isolated job directory. The caller must upload returned derivatives to private storage with create-only semantics, verify existing objects by reading their bytes and comparing SHA-256 plus size before retry reuse, commit the worker-reported hashes in the ready manifest transactionally, and call `cleanupVideoResult` after upload/commit or failure. The database cannot independently verify Storage object bytes; that is the trusted Storage adapter’s responsibility.

Do not expose this function directly as an HTTP endpoint. Do not pass browser-supplied paths, arguments, URLs, bucket names, or output paths into it.

## Not yet implemented

- Production worker service image and entrypoint; the current Dockerfile is a CI test harness only.
- Dated Debian snapshot and full transitive package lock; the Node base image is digest-pinned and FFmpeg package version is exact, but repository state is not snapshot-pinned.
- A VM/microVM or stronger sandbox runtime for hostile media; OCI container restrictions alone are not a complete security boundary.
- Worker API authentication, queue claim/lease, idempotent completion and bounded concurrency.
- Actual poster-sanitizer adapter and private Storage adapter. The sanitizer callback in the integration test is only a smoke-test transformation, not the production image sanitizer.
- iOS/Android media fixtures, a broader malformed-file corpus and adversarial decoder tests.
- Deployment, monitoring, retry/dead-letter handling and cleanup scheduler.

Until those items and the staging acceptance gates are complete, video remains disabled for publication.
