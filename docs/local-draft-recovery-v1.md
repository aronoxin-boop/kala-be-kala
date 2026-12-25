# Local listing draft recovery v1

## Scope

The listing form can save one unfinished draft in the current browser profile. This is a local convenience feature only; it is not an account-synced draft and does not create, upload, or publish a listing.

## User control and privacy

- Automatic saving is **off by default** and requires the user to enable the checkbox.
- A manual save button is also available.
- The draft is stored in the browser's IndexedDB database, not localStorage, cookies, Supabase, or a remote API.
- The stored fields are explicitly allowlisted. Authentication tokens, account identifiers, and session data are not included.
- Media source files and prepared derivatives are stored as local Blob records so the user can recover the selected media after reopening the page.
- The UI warns users not to enable local draft storage on a public/shared device. IndexedDB is origin-scoped browser storage, not an encrypted vault; anyone with access to the same unlocked browser profile may be able to inspect it.
- A draft expires seven days after its latest successful save. Expired or malformed drafts are discarded when loaded.
- The user can explicitly delete the saved draft or clear the form; clearing the form also deletes the local draft.
- Browser storage quotas and eviction policies vary. A quota error is reported to the user; successful recovery cannot be guaranteed if the browser removes site data or the device runs out of storage.

## Media handling

The draft store keeps up to eight selected media items, each no larger than the existing 50 MiB per-file limit. It preserves source files for items that still need preparation and keeps prepared derivatives for ready items. Ordering and per-item state are preserved. The form blocks preview validation while any selected media item is not ready.

Media preparation is serialized through one in-page task queue. This limits simultaneous image decoding/canvas work on memory-constrained mobile devices; a failed task does not block later items. New selections, retries, and restored queued items use the same queue. Removing an item or clearing the form marks it cancelled, and the completion handler checks that it is still present before accepting a result. Preview object URLs are revoked before the preview is rebuilt and when the form is cleared. Image preparation closes decoded image bitmaps and resets the temporary canvas dimensions after encoding, including failed encoding paths, to release browser graphics memory promptly. Before preview URLs are revoked, video elements are paused and detached from their sources and image elements have their sources cleared. Real browser File objects also undergo a bounded 64-byte magic-signature preflight for supported image and video containers before preparation. This is only an early consistency check; it does not replace server-side file inspection, malware scanning, authorization, or upload limits.

The browser may still lose the most recent keystrokes if it closes before the short autosave debounce completes. Users can use the manual save action before leaving.

## Explicit non-goals

- No remote backup or cross-device synchronization.
- No account binding or server upload.
- No claim of encryption at rest.
- No change to public deployment or live Supabase configuration.
