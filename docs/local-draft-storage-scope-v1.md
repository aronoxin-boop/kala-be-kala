# Local draft storage scope and bounds (v1)

## What changed

- Local draft records are stored under a scope-specific IndexedDB key: `active:<scope>`.
- `createLocalDraftStore({ scope })` accepts a validated scope string. A scope callback is also supported and is resolved for each save/load/clear operation, so an auth-state change does not keep using the previous account's key.
- Use a stable authenticated user ID as the scope after sign-in, and a distinct `anonymous` scope while signed out. Do not use email addresses, access tokens, or other credentials as scope values.
- Scope strings are restricted to 1–128 ASCII letters, digits, dot, underscore, colon, and hyphen.
- Saved listing text and category attributes are bounded before IndexedDB persistence: title 100, category 80, province/city 60, offered item 160, up to five wants of 160 each, description 3000, up to 40 primitive category attributes with keys up to 100 and values up to 160 characters.
- Only allowlisted fields are saved; authentication/session fields are not persisted.

## Integration status and limitation

The current `index.html` still constructs `createLocalDraftStore()` without an account scope. It therefore continues to use the default `device` scope. The scoped storage API is implemented and unit tests are authored, but account-aware scope switching is **not yet wired into the live page**. Do not describe cross-account isolation as active until the page supplies the current auth user's stable ID and switches to the anonymous scope on sign-out.

The local draft remains browser-local IndexedDB data, is not encrypted by this feature, and expires after seven days. It is not a server backup or a cross-device sync feature.

## Verification

Tests added in `tests/local-draft-store.test.mjs` cover scope-key separation, invalid scope rejection, and field-size/count bounds. They are authored but must pass the repository CI before being treated as verified. No live Supabase, public deployment, or `main` branch change was made.
