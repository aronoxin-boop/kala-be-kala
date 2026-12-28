# Isolated video processor prototype

This directory contains a provider-neutral Node.js processing engine. It is not a deployed service and is not connected to Supabase, Storage, Auth, a job queue, or the listing UI.

## Runtime prerequisites

- Node.js 22 or later.
- FFmpeg and ffprobe installed in the isolated worker image.
- A trusted poster sanitizer supplied by the worker composition root. The engine deliberately refuses to run without one.
- A private, bounded working directory with sufficient temporary disk space.

Run the repository unit suite with `npm test`. The current worker tests use an injected process runner to test policy and orchestration without requiring FFmpeg binaries. They do not prove real codec compatibility, FFmpeg sandboxing, CPU/memory bounds, or end-to-end poster sanitization.

## Current engine boundary

`processVideo` accepts a server-selected local source path and a UUID job identifier. It rejects symlink/non-regular input files and unsupported extensions, probes the source, enforces stream/duration/dimension/frame-rate policy, invokes FFmpeg with fixed argument arrays, re-probes the MP4 derivative, creates a poster frame, and requires a separately supplied sanitizer before returning paths. On failure it removes the isolated job directory. The caller must upload returned derivatives to private storage, commit the ready state transactionally, and call `cleanupVideoResult` after upload/commit or failure.

Do not expose this function directly as an HTTP endpoint. Do not pass browser-supplied paths, arguments, URLs, bucket names, or output paths into it.

## Not yet implemented

- Container image and pinned OS/FFmpeg build.
- Worker API authentication, queue claim/lease, idempotent completion and bounded concurrency.
- OS/container CPU, memory, process, network and filesystem sandbox configuration.
- Actual poster-sanitizer adapter and private Storage adapter.
- Real iOS/Android media fixtures, malformed-file corpus and real FFmpeg integration tests.
- Deployment, monitoring, retry/dead-letter handling and cleanup scheduler.

Until those items and the staging acceptance gates are complete, video remains disabled for publication.
