# Local listing draft recovery bridge

The reload recovery bridge lives in `src/app/listing-local-draft-recovery.js`.

- It loads the account-scoped local IndexedDB draft and never creates a new server draft during recovery.
- It requires the persisted server draft UUID before calling the authenticated recovery workflow.
- It passes the actual local media queue IDs, not inferred sort-order IDs.
- It uses the prepared image when present, otherwise only accepts a source whose declared type is JPEG, PNG, or WebP. Unsupported or not-yet-prepared media fails closed and requires reselection/preparation.
- It resumes only the suffix after the server-confirmed media count; retry remains delegated to the submission controller.
- The local draft's remote UUID is persisted through `setRemoteDraftId`, intended to be supplied as the workflow's `onDraftCreated` callback.

This is a tested integration adapter, not a live page connection. The served page remains preview-only; beta Supabase configuration, deployed functions, real Storage acceptance, and browser/device tests remain release blockers. No live backend, credentials, or production settings are changed.
