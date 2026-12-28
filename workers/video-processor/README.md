# Isolated video processor prototype

This directory contains a provider-neutral Node.js processing engine. It is not a deployed service and is not connected to Supabase, Storage, Auth, a job queue, or the listing UI.

## Runtime prerequisites

- Node.js 22 or later.
- FFmpeg and ffprobe installed in the isolated worker image.
- A trusted poster sanitizer supplied by the worker composition root. The engine deliberately refuses to run without one.
- A private, bounded working directory with sufficient temporary disk space.

Run the repository unit suite with `npm test`. The policy/orchestration tests use an injected process runner. A separate opt-in real integration test generates a synthetic MP4, transcodes it with real FFmpeg, checks H.264/AAC output with FFprobe, and decodes the derivative. CI runs that integration test on Ubuntu 24.04 after installing the distribution FFmpeg package. This is a codec/runtime smoke test, not proof of container sandboxing, pinned production binaries, mobile-device compatibility, or adversarial-media safety.

## Current engine boundary

`processVideo` accepts a server-selected local source path and a UUID job identifier. It opens the source without following symlinks, checks its type and size, copies it through a bounded file-descriptor loop into a per-job private directory, then probes that isolated copy. It enforces extension/container-specific video codec and stream policy, duration/dimension/frame-rate limits, invokes FFmpeg with fixed argument arrays, re-probes the MP4 derivative, creates a poster frame, and requires a separately supplied sanitizer before returning paths. On failure it removes the isolated job directory. The caller must upload returned derivatives to private storage, commit the ready state transactionally, and call `cleanupVideoResult` after upload/commit or failure.

Do not expose this function directly as an HTTP endpoint. Do not pass browser-supplied paths, arguments, URLs, bucket names, or output paths into it.

## Not yet implemented

- Production container image and pinned OS/FFmpeg build.
- Worker API authentication, queue claim/lease, idempotent completion and bounded concurrency.
- OS/container CPU, memory, process, network and filesystem sandbox configuration.
- Actual poster-sanitizer adapter and private Storage adapter. The sanitizer callback in the integration test is only a smoke-test transformation, not the production image sanitizer.
- Real iOS/Android media fixtures, malformed-file corpus and adversarial decoder tests.
- Deployment, monitoring, retry/dead-letter handling and cleanup scheduler.

Until those items and the staging acceptance gates are complete, video remains disabled for publication.
