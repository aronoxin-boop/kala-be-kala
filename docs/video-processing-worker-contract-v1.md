# Video processing worker contract v1

Status: implementation contract / isolated engine prototype started; no worker provisioned
Date: 2026-12-28
Scope: canonical UUID-based `public.listings` media only. Legacy numeric `public.ads/ad_media` remains isolated.

## Prototype status

A provider-neutral Node.js engine now exists at `workers/video-processor/processor.mjs`, with policy/orchestration tests in `tests/video-processor.test.mjs`. It performs source-file checks, ffprobe policy validation, fixed-argument FFmpeg transcoding, output re-probing, poster extraction, and requires a trusted poster-sanitizer callback. It is deliberately not wired to HTTP, Supabase, Storage, a queue, or the listing UI. The test runner is injected; these tests do not claim real FFmpeg execution or container isolation. See `workers/video-processor/README.md` for current boundaries and missing work.

## 1. Decision

Do not transcode or fully decode video inside a hosted Supabase Edge Function. Keep Edge Functions responsible for authentication, reservation, job creation, status reads and short control-plane operations. Run media probing, decoding, transcoding and thumbnail generation in a separately isolated container worker.

Reason: the current Supabase hosted Edge Function limits are 256 MB memory and 2 seconds of CPU time per worker (wall-clock duration is plan-dependent). FFmpeg work is CPU- and memory-intensive; a long wall-clock allowance does not remove the CPU limit. An Edge Function may not publish a video merely because its extension, MIME or first bytes look plausible.

This decision is provider-neutral. No paid transcoding vendor, VPS, recurring subscription, secret or hosted resource is selected or provisioned by this document.

## 2. Proposed beta media policy (must be validated with real-device fixtures)

The following are conservative starting values for implementation and benchmarking, not claims about current live enforcement:

- Source containers: MP4 and WebM only. MOV, M4V, 3GP/3G2 and arbitrary containers are rejected; renaming an extension is never transcoding.
- Maximum source size: 50 MiB, consistent with the existing reservation ceiling.
- Maximum duration: 30 seconds.
- Maximum input dimensions: 1920 x 1080; reject excessive decoded pixel counts before full transcode.
- Maximum frame rate: 30 fps.
- One video per listing, with the existing eight total media slots retained.
- Canonical output: MP4, H.264 video, AAC audio when an audio stream exists, yuv420p, fast-start metadata, no subtitles, data streams, attachments, chapters or embedded cover art.
- Maximum output size: 25 MiB. If the chosen bitrate/profile cannot meet this bound, reject rather than silently exceed storage budgets.
- Generate one poster frame and pass it through the existing image sanitizer. The poster is a derivative, not a screenshot of the raw source.
- No audio-only uploads, animated containers, multi-angle/multi-video streams or HDR preservation in beta.

Before freezing these values, benchmark representative iPhone/Android files, low-bandwidth uploads and malformed/adversarial samples. Change the policy only with corresponding UI, reservation, worker, SQL and test updates.

## 3. Storage separation

Use two private locations with distinct purposes:

1. Quarantine/source bucket: receives the exact user upload. It is never signed for public listing delivery.
2. Delivery/derivative bucket: contains only worker-produced, probed and validated MP4 outputs and sanitized poster images.

Do not overwrite a source object in place and then treat it as trusted. Source and derivative paths must be different, random, server-generated and bound to the same owner/listing/media/job identifiers. The worker must not accept arbitrary bucket names or object paths from a browser request.

The original source is retained only for a short, explicit retry window, then removed by bounded idempotent cleanup. Rejected sources are removed promptly after the rejection state is durable, subject to a short operational recovery window.

## 4. State and transaction contract

Do not overload the current `deletion_state = ready|deleting` field. Add an independent processing lifecycle in a private job table or equivalent:

- `queued`: source upload is complete and the job is eligible for a worker claim.
- `processing`: worker holds a bounded lease and attempt number.
- `ready`: validated derivative and poster exist; a transaction has inserted/updated canonical listing media metadata to reference only those derivative paths.
- `rejected`: policy or processing failed permanently; never deliver.
- `retry_wait`: transient infrastructure failure; eligible after bounded backoff.
- `dead`: retry ceiling reached; requires operator review.

Required job attributes: opaque UUID, owner_id, listing_id, source_path, source MIME/byte size, status, attempt_count, next_attempt_at, lease_token/hash, lease_expires_at, safe reason code, source checksum, output paths/checksums/byte sizes, worker version, created/updated/completed timestamps.

Invariants:
- Reservation is not proof of valid media.
- Storage upload completion is not proof of valid media.
- Only a worker claim with a current lease may transition a job from queued/retry_wait to processing.
- A stale worker cannot complete a job after its lease has been replaced.
- Repeated completion with the same job, source checksum and derivative checksums is idempotent.
- Derivative objects are written to private storage before the database marks the job ready.
- The database transaction that marks ready must also make only the derivative paths deliverable; it must never point a ready row at the source path. The trusted worker computes SHA-256 over the exact local derivative bytes and records both hashes in the manifest. Uploads are create-only; on retry, an existing object is reusable only after the Storage adapter reads it and verifies byte count and SHA-256. Database hashes are worker attestations, not independent Storage-byte verification.
- A failed derivative write must not create ready metadata.
- A listing that is deleted, paused, expired or no longer owned at completion cannot be published by a stale worker.
- Deletion and processing must coordinate so a worker cannot resurrect a deleted listing or media row.
- Delivery signs only a derivative belonging to a ready media record on an active, non-deleted, unexpired listing.

## 5. Worker execution contract

The worker is a non-root container with:
- FFmpeg and ffprobe versions pinned in the image and recorded on each job.
- No shell interpolation of file names or metadata. Invoke subprocesses with a fixed argument array.
- No network access from the decoder/transcoder process; no arbitrary URL inputs or remote protocols.
- Read-only root filesystem, bounded temporary disk, CPU, memory, process count and wall-clock timeout.
- One job per isolated working directory; clean temporary files on success, failure, timeout and container restart.
- Strict input/output byte limits and a decoded-pixel/frame budget.
- No logging of source bytes, full signed URLs, JWTs, secrets, personal metadata or original file names.
- A bounded worker concurrency limit derived from measured peak memory per transcode.
- Health checks, graceful shutdown, lease expiry recovery and a dead-letter alert path.

Probe before transcoding. Reject unless the probe reports exactly one supported video stream, at most one supported audio stream, allowed codecs/container, expected duration/dimensions/frame rate and no disallowed stream types. The prototype codec allowlist is H.264, HEVC, MPEG-4 Part 2 or AV1 in MP4; VP8, VP9 or AV1 in WebM; and AAC, Opus, Vorbis or MP3 for a single optional audio stream. Reject attached-picture/cover-art streams. Keep the extension-to-container-to-codec mapping explicit; never treat an extension or MIME declaration as codec evidence. Probe output is untrusted input: parse it defensively and impose a maximum output length.

Transcode with a fixed, reviewed profile. Strip container, stream, chapter and location metadata. Do not pass through arbitrary subtitle, attachment, data or secondary streams. After transcode, run ffprobe again and verify output container, codec, dimensions, frame rate, duration, stream count and byte size. Decode representative frames (including first and final frames) to detect truncation/corruption. Generate a poster from a decoded frame and sanitize it through the image pipeline.

The worker must never fetch a user-provided URL, execute user-provided arguments, or trust the client-declared MIME type as authoritative.

## 6. Queue and API boundaries

The browser may:
- reserve an upload using the existing authenticated reservation endpoint;
- upload to the private quarantine location with non-overwrite semantics;
- request job creation/finalization using its authenticated session;
- poll a bounded owner-scoped processing status endpoint.

The browser may not:
- create or claim jobs directly;
- set status, attempts, leases, output paths, MIME validation results or moderation state;
- read another user's job or source;
- receive worker credentials or service-role secrets;
- request a signed URL for a queued, processing, rejected, deleting or source object.

The control plane must atomically verify the unexpired reservation, authenticated owner, draft listing, source object ownership, actual object size and path, then enqueue one idempotent job. Repeated job creation must return the same job for the same reservation/source, not enqueue duplicate transcodes.

Worker claims should use a bounded database claim operation with row locking / skip-locked semantics and a lease. Completion and failure calls must authenticate the worker, verify the lease and validate all server-generated paths. Worker-only database coordination functions are placed in the non-exposed `kala_private` schema; browser roles receive no schema usage or execute rights. Prefer a narrowly scoped worker identity and storage permissions; if a privileged Supabase secret is unavoidable for an initial isolated beta, keep it only in the worker's secret store, rotate it, restrict network ingress, and never expose it to the browser or logs.

## 7. Retry, cleanup and abuse controls

- Retry only transient failures (worker interruption, temporary Storage/network failure), with exponential backoff and jitter.
- Invalid container, unsupported codec, duration/dimension/frame-rate violation, decode failure and policy violation are terminal rejection reasons.
- Cap attempts and processing time per job; do not retry permanent failures.
- Enforce per-user upload, processing and storage quotas before job creation.
- Rate-limit job creation and status polling.
- Expire abandoned reservations and quarantine objects through the existing bounded cleanup approach.
- Clean partial derivatives if a job fails before its ready transaction.
- Store lowercase SHA-256 digests for normalized MP4 and sanitized poster; use create-only writes and treat a key collision with a different digest as a hard conflict.
- A database-stored digest is not proof of remote bytes unless the trusted Storage adapter verifies the object content.
- Make cleanup idempotent; an already-absent object is success.
- Keep a small safe audit record (job ID, user/listing IDs, worker version, state, reason code, sizes, durations and timestamps), not file contents or sensitive metadata.

## 8. Required tests before enabling video

1. Valid MP4 and WebM source files from current iOS and Android devices.
2. Spoofed extension/MIME, wrong magic/container, truncated headers and truncated media near end-of-file.
3. Malformed EBML/MP4 boxes, oversized dimensions, excessive frame rate/duration, multi-video/audio/subtitle/data streams.
4. Decoder timeout, memory/disk exhaustion, process crash, lease expiry and duplicate worker completion.
5. Output re-probe failure, missing/oversized poster, failed poster sanitization and derivative upload failure.
6. Stale worker after listing deletion/pause/expiry.
7. Cross-user source/job access attempts and attempts to sign original source URLs.
8. Retry ceiling, dead-letter path, orphan cleanup and idempotent replay.
9. iOS/Android playback, orientation, audio, seek/fast-start and low-bandwidth behavior.
10. Load test at the chosen concurrency limit with measured CPU, memory, disk and cost.

Do not enable video until all security, compatibility, operational and cost gates pass.
