# Mobile media compatibility and normalization v1

Status: implementation groundwork only on `architecture/blueprint-v1`. No Supabase bucket, migration, Edge Function, external processor, or production setting has been deployed.

## Product goal

A listing creator should be able to select common photos and videos produced by iPhone, Samsung, Xiaomi, and other phones. File-picker acceptance is not the same as guaranteed decoding, conversion, upload, or cross-browser playback. The UI and server must report those stages honestly.

## Source formats and practical support

| Source | Typical origin | Browser preview / conversion | Server's current canonical upload contract |
|---|---|---|---|
| JPG/JPEG | Most phones | Native | Supported |
| PNG | Screenshots / exports | Native | Supported |
| WebP | Apps / exports | Native | Supported |
| HEIC/HEIF | iPhone / some Android | Browser-dependent; normalize when native decoder works | Not supported yet |
| AVIF | Newer Android / apps | Browser-dependent; normalize when native decoder works | Not supported yet |
| DNG/RAW | Pro camera modes | Usually needs a capable decoder; browser-dependent | Not supported yet |
| TIFF | Export / editing apps | Browser-dependent | Not supported yet |
| MP4 | Android / exports | Widely supported, codec still matters | Supported |
| MOV | iPhone | Browser/container/codec-dependent | Not supported yet |
| 3GP/3G2 | Older Android devices | Browser-dependent; often legacy codecs | Not supported yet |
| M4V | Apple ecosystem | Browser/codec-dependent | Not supported yet |
| WebM | Browser/app exports | Widely supported | Supported |

The source-format list is intentionally broader than the currently uploadable server contract. Do not silently widen the server allowlist without validating file signatures and deciding how the original is normalized or delivered.

## Implemented groundwork

- The browser preflight allowlist recognizes the source formats above.
- `normalizeImageForUpload` provides a dependency-free browser-native re-encoding path for all still images when the browser can decode the source; even canonical JPEG/PNG/WebP are re-encoded to strip source metadata.
- All still images are converted to WebP where supported, with JPEG fallback; the derivative is dimension-capped at 3000 px on its longest side. Transparent pixels are flattened onto white only when JPEG fallback is required.
- Canvas re-encoding drops source metadata such as EXIF GPS fields from every derivative. The original source is not uploaded by this helper.
- The decoder is closed after use, and unsupported browser decoders fail closed with a specific error.
- Unit tests cover metadata-stripping re-encoding for canonical formats, HEIC/AVIF conversion, WebP-to-JPEG fallback, unsupported decoder, oversized decoded dimensions, and video rejection by the still-image converter.

## Explicit limitations

- The still-image normalizer is now wired into the listing form's local selection/preview flow through `prepareMediaSelection`; each file reports ready, converted, or unsupported status. A failed conversion is never represented as upload-ready. MOV/3GP/3G2/M4V are preview candidates only and remain blocked from upload until real transcoding exists; MP4/WebM are the only currently upload-ready video containers.
- The current UI does not yet upload these prepared files. The prepared `File` objects are held only during the selection operation; a durable upload queue and service integration remain future work.
- Native decoding differs by browser and OS. HEIC, DNG, TIFF and even AVIF can fail on a browser that lacks the corresponding decoder; the user must receive a clear fallback instruction.
- This module only normalizes still images. It does not transcode MOV, 3GP, 3G2 or M4V video into MP4.
- The current UUID listing-media reservation/finalization functions, SQL constraints, and Storage path contract still accept only JPEG, PNG, WebP, MP4 and WebM. Non-canonical mobile files must not be sent to those endpoints.
- The form remains local-preview-only. No upload or publication behavior is activated.

## Why not put all conversion in Supabase Edge Functions?

Current Supabase documentation lists 256 MB worker memory and 2 seconds of CPU time for hosted Edge Functions. Its image-manipulation example warns that complex processing or images larger than 5 MB can hit resource limits. A 50 MiB phone photo or video transcoding job is therefore not a safe default workload for this Free-plan project. Storage image transformations also require Pro or above, and HEIC is listed as a supported source but not as a supported transformed result.

No paid image service, third-party transcoder, plan upgrade, or external secret is approved or configured.

## Recommended next steps

1. Add a dedicated in-memory upload queue that retains only prepared derivatives and clearly handles retry/removal; do not upload unsupported originals.
2. Keep MP4/WebM as the guaranteed v1 video upload formats. The UI now explicitly blocks MOV/3GP/M4V from upload readiness and asks users to convert them to MP4 (H.264); never rename a container as a substitute for transcoding. A separate transcoding worker can be evaluated after cost/security review.
3. Only after selecting a processing architecture should UUID SQL constraints, reservation parsing, Edge Function magic-byte validation, Storage MIME allowlist and delivery metadata be changed together.
4. Before production, test representative physical devices and real files, including large 48MP photos, HEIC sequences, rotated EXIF images, transparent PNGs, MP4 H.264/AAC, and iPhone MOV files with different codecs.

## Acceptance criteria

- An unsupported browser decoder never causes the original file to be uploaded under a fake JPEG/WebP MIME type.
- Conversion errors are visible and actionable; one bad file does not silently disappear.
- The normalized derivative's actual MIME, extension, size, and magic bytes are checked again by the server.
- GPS/EXIF metadata is absent from public derivatives unless an explicit product requirement says otherwise.
- Originals stay private and are never delivered as public media by default.
- Vehicle images remain blocked from public delivery until the real license-plate redaction pipeline is implemented and verified.
