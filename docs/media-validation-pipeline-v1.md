# Media validation and sanitization pipeline v1

Status: architecture decision / implementation plan  
Date: 2026-12-26  
Scope: UUID-based `public.listings` media only. Legacy `public.ads` media remains separate and unchanged.

## 1. Current security boundary and known limitation

The current listing-media finalization path is **signature preflight, not full media validation**.

`finalize-listing-media` requests only bytes 0-15 from the private Storage object, checks the returned Content-Type, total byte size, owner/listing path and a short file signature, then calls `finalize_listing_media`. This can reject obvious extension/MIME/signature mismatches, but it does not prove that the entire image or video can be decoded, that the file is structurally complete, that it contains no hostile parser edge cases, or that image metadata has been removed.

The current `listing_media` table has `deletion_state = ready|deleting`; it does not yet distinguish uploaded, processing, rejected and sanitized-ready media. The delivery endpoint currently signs the original object for rows whose deletion state is ready. Therefore the present implementation must not be described as a malware scan, full decoder validation, video transcode, or EXIF/GPS scrub.

## 2. Target state machine

Keep upload, processing and deletion as separate concerns:

- `uploaded`: bytes exist in a private quarantine location; not deliverable.
- `processing`: a worker has atomically claimed the object with a bounded lease.
- `ready`: a validated, normalized derivative exists in private delivery storage; only this state may be signed for delivery.
- `rejected`: decode, policy, limits or normalization failed; never deliver.
- deletion remains an independent `ready|deleting` lifecycle or equivalent tombstone.

A reservation is not proof of valid content. A successful Storage upload is not proof of valid content. A successful finalization request must not make an original upload publicly deliverable.

Every transition must be owner/path-bound, idempotent and server-controlled. Worker claims need a lease/attempt count so retries cannot publish partial output or race each other. The delivery function must select only a ready derivative path, never the quarantine/original path.

## 3. Image processing

### Required server-side pipeline

1. Upload into a private quarantine namespace/bucket. Do not expose a signed URL to ordinary visitors.
2. Verify reservation, authenticated owner, canonical path, actual byte count and allowed source MIME using trusted server data.
3. Decode the complete image with a maintained decoder in an isolated processing step. Reject decode errors, unsupported formats, animated/multi-frame content unless explicitly supported, excessive dimensions/pixel count, and malformed/truncated data.
4. Apply orientation before re-encoding.
5. Re-encode to an allowlisted canonical output format (initial target: JPEG or WebP), with explicit quality/dimension policy.
6. Strip metadata/profiles before writing the derivative. In particular, do not preserve EXIF GPS, camera serials, embedded thumbnails, comments or arbitrary application metadata.
7. Decode/check the generated derivative again; verify its actual format, dimensions and byte size.
8. Write derivative to private delivery storage; only then atomically mark the media ready and store the derivative path and validated metadata.
9. Keep the original private only for a short, explicit retry/appeal window, then remove it through idempotent cleanup. Do not issue original-object URLs.

Browser-side canvas conversion may improve upload size and UX, but it is never the security boundary because clients can bypass it.

### Candidate implementation technology

Supabase documents WebAssembly support in Edge Functions and provides an ImageMagick WASM example. The current documented WASM package is `@imagemagick/magick-wasm`; the current npm release observed during this review is 0.0.47. Its API exposes image decode/read, auto-orientation and metadata/profile stripping. Pin an exact version and bundle the WASM asset; do not use an unpinned range in production.

This is a candidate, not yet approved for production processing. Supabase's hosted Edge Function limits currently document 256 MB maximum memory and 2 seconds of CPU time per worker. ImageMagick may exceed those constraints for large or adversarial inputs. Before choosing limits or wiring this into finalization, benchmark representative JPEG/PNG/WebP files and worst-case dimensions in the actual Edge runtime. Set compressed-byte, decoded-pixel, frame-count and output-byte caps from measured safety margins, not from compressed file size alone.

### Isolated ImageMagick WASM experiment (not production)

An isolated proof-of-concept now exists in:
- `supabase/functions/_shared/media-image-sanitizer-poc.ts`
- `supabase/functions/_shared/media-image-sanitizer-poc.test.ts`

It pins `@imagemagick/magick-wasm@0.0.47`, initializes the WASM binary, accepts only JPEG/PNG/WebP input, requests a full image collection decode, rejects multi-frame input, applies EXIF orientation, strips profiles/comments, and re-encodes to WebP. ImageMagick resource ceilings are set before decode: width/height 4096, image list length 1, profile size 1 MiB, pixel-cache memory 96 MiB and processing time 2 seconds. Additional experiment-only limits are 4 MiB compressed input, 4 million decoded pixels, 2048-pixel longest edge and 2 MiB output.

The prototype now has five Deno tests for successful decode/re-encode, EXIF orientation normalization, GPS/profile/comment stripping, malformed/truncated bytes and the compressed-input cap. The orientation test generates a JPEG with a non-default orientation and checks that the sanitized WebP has the expected rotated dimensions and default orientation. The metadata test generates a JPEG, injects a structurally valid EXIF APP1 segment with a GPSInfoIFDPointer and latitude/longitude rational values, verifies that the source contains the GPS IFD and that ImageMagick recognizes its EXIF profile, then checks that the sanitized WebP contains no EXIF profile or comment. This is a controlled synthetic GPS fixture, **not yet a photograph produced by a real camera or phone**; testing real-world maker notes, alternate EXIF layouts, ICC color-management and resource benchmarks remains required.

The experiment is deliberately not imported by any production Edge Function. It is not connected to upload, finalization or delivery. The Supabase image-manipulation guide warns that hosted Edge Functions may hit resource limits for complex processing or images above 5 MB; its general worker limit also documents 256 MB memory and 2 seconds CPU. Consequently these conservative prototype limits are test inputs, not evidence that the Edge runtime can safely process the maximum case. Measure in CI and, before production, in an isolated runtime with realistic adversarial files. If the measured envelope is too narrow, move image processing to a controlled worker rather than increasing limits blindly.

Current execution status: media-validation unit-test run `51972114526`, created for the preceding orientation-test commit, remains queued. No run has yet been returned for the latest GPS-fixture commit `53e682e2ad34d33873c729e37eecb201f39476ee`. No successful Deno test or resource benchmark is claimed.

## 4. Video processing

The detailed implementation contract is maintained in [video-processing-worker-contract-v1.md](./video-processing-worker-contract-v1.md). The current decision is to keep CPU-heavy probing/transcoding in a separately isolated container worker, not a hosted Edge Function. This is based on the documented Edge Function resource limits and must be revisited only if the runtime limits or measured workload materially change.


A 16-byte MP4/WebM signature is not video validation. It does not establish a valid container, safe streams, supported codecs, duration, dimensions, frame rate or successful decode.

Do not attempt to claim full video validation by extending the magic-byte list. A production video path needs a real container parser and preferably a bounded transcode/remux step (for example, a controlled FFmpeg-based worker) with explicit limits for duration, resolution, frame rate, streams, codec and output size. The worker must run with resource limits and must never publish an unprocessed original merely because its header matched.

The Supabase Edge Function runtime is not assumed to be a suitable FFmpeg host. Evaluate a self-hosted/container worker first. Do not add a paid external processing vendor or incur a recurring cost without explicit approval. Until a worker is available, video uploads may be accepted into private quarantine but must remain pending and unavailable to public signed-URL delivery; if that product behavior is not acceptable, defer video publication rather than weakening the validation gate.

## 5. Storage and database changes required before wiring

- Add explicit processing status and sanitized derivative metadata/path. Do not overload `deletion_state`.
- Ensure all original/quarantine objects remain private.
- Ensure RLS and Edge Functions cannot sign a URL for pending, rejected, deleting or original objects.
- Ensure only the trusted worker can mark media ready or choose the derivative path.
- Add an atomic claim/lease mechanism, retry ceiling, rejection reason code and orphan cleanup.
- Make derivative writes idempotent and deterministic per source object/version.
- Avoid exposing detailed decoder errors to the client; log safe reason codes without file bytes or signed URLs.
- Preserve the existing eight-file and aggregate-byte reservations, but add decoded-pixel and video-duration budgets.
- Add tests for two-user isolation, replay, worker crashes, partial derivative writes, stale leases, deleted/paused listings, and attempts to request original paths.

## 6. Verification gates

Do not call this pipeline complete until all of the following pass:

1. Unit tests for accepted and rejected image/video fixtures, including truncated and malformed containers.
2. Decoder tests that prove a valid full decode, not just a header match.
3. Metadata tests proving GPS/EXIF/comment/profile data is absent from output.
4. Resource tests at the configured maximum dimensions/bytes and under concurrent requests.
5. Integration tests proving only a sanitized derivative in `ready` state can receive a signed URL.
6. Retry/idempotency and cleanup tests.
7. CI type-check and test jobs complete successfully.

## 7. Current implementation boundary

This document does not change the live Supabase project, Storage buckets, deployed Edge Functions, or production schema. Existing UUID listing media remains a draft-only design on the development branch. Do not deploy migrations or change the live project without explicit approval.

## References

- Supabase Wasm modules: https://supabase.com/docs/guides/functions/wasm
- Supabase image manipulation with ImageMagick WASM: https://supabase.com/docs/guides/functions/examples/image-manipulation
- Supabase Edge Function limits: https://supabase.com/docs/guides/functions/limits
- ImageMagick WASM API: https://github.com/dlemstra/magick-wasm
- ImageMagick WASM npm release: https://www.npmjs.com/package/@imagemagick/magick-wasm
