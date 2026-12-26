# Local draft storage scope and bounds (v1)

## What changed

- Local draft records are stored under a scope-specific IndexedDB key: `active:<scope>`.
- `createLocalDraftStore({ scope })` accepts a validated scope string. A scope callback is also supported and is resolved for each save/load/clear operation, so an auth-state change does not keep using the previous account's key.
- Use a stable authenticated user ID as the scope after sign-in, and a distinct `anonymous` scope while signed out. Do not use email addresses, access tokens, or other credentials as scope values.
- Scope strings are restricted to 1–128 ASCII letters, digits, dot, underscore, colon, and hyphen.
- Saved listing text and category attributes are bounded before IndexedDB persistence: title 100, category 80, province/city 60, offered item 160, up to five wants of 160 each, description 3000, up to 40 primitive category attributes with keys up to 100 and values up to 160 characters.
- Only allowlisted fields are saved; authentication/session fields are not persisted.
- Media filenames, MIME labels, modification timestamps, declared byte sizes, and stored Blob sizes are checked again during restore; a size mismatch invalidates the draft rather than restoring a misleading file.
- Restored media IDs must be positive and unique. Media entries remain capped at eight files and 50 MiB per source/prepared file.
- Combined source plus prepared media stored in one draft is capped at 240 MiB to reduce browser-quota exhaustion risk; each individual file remains capped at 50 MiB.
- The record expiry is checked against its save timestamp as well as the current time, so a locally modified record cannot extend its lifetime beyond the seven-day policy.

## Integration status and limitation

The live page now supplies a dynamic scope callback to `createLocalDraftStore`: authenticated sessions use the Supabase user ID, signed-out sessions use the `anonymous` scope, and loading/error states block local-draft operations until identity is known. Auth transitions cancel pending autosave timers and refresh draft availability under the new scope. The store captures the scope before asynchronous save work begins, preventing a session switch during IndexedDB initialization from redirecting one user's pending save into another user's key.

The local draft remains browser-local IndexedDB data, is not encrypted by this feature, and expires after seven days. It is not a server backup or a cross-device sync feature.

Autosave is opt-in. Recovery can restore only the most recent save whose IndexedDB transaction completed successfully; edits made after that commit, including a tab/browser crash before the next save completes, are not guaranteed to survive. Browser storage eviction, private-browsing restrictions, device loss, and quota limits can also prevent recovery. A restored local media file is not proof of server upload or publication; media must still pass preparation and the later server upload workflow.

The live form schedules preparation only for newly accepted files and tracks an in-flight scheduling flag per queue entry. This avoids re-enqueuing older queued items when a second file-selection event occurs, and prevents rapid repeated clicks on a failed item's retry control from scheduling duplicate preparation tasks. Queue order remains the user's displayed order; moving or removing an entry does not change the identity of the file currently being prepared.

The media preview uses a per-entry object-URL store: an unchanged prepared file reuses its existing URL across queue renders, while removed or replaced entries release only their own URL. Before replacing preview DOM nodes, video elements are paused and detached from their sources; page-hide/unload cleanup releases all remaining preview URLs. This reduces unnecessary URL churn and avoids retaining active video elements across repeated queue updates. It does not replace browser/device memory limits or a real-device media playback test.

## Verification

Tests in `tests/local-draft-store.test.mjs` cover scope-key separation, invalid scope rejection, field-size/count bounds, dynamic scope changes, a session switch while an asynchronous save is pending, rejection of tampered media metadata/IDs and expiry, and the combined source/prepared-media storage cap. They are authored but must pass the repository CI before being treated as verified. No live Supabase, public deployment, or `main` branch change was made.
