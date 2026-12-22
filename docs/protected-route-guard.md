# Protected route guard — frontend contract

Status: implemented and unit-tested; not yet wired to production navigation or deployed Auth.

## Purpose
- src/app/protected-route-guard.js checks the current Supabase Auth user before a protected screen/action runs.
- Anonymous access returns allowed: false and may invoke an injected sign-in prompt callback.
- Auth errors fail closed and propagate; they never grant access.
- Protected actions execute only after authService.getCurrentUser() returns a verified user.

## Security boundary
This is a user-experience guard, not an authorization boundary. Every write and protected read must still be enforced by database RLS or server-side authorization. Services must independently derive identity from the authenticated Supabase client and must never trust a user ID supplied by the UI.

## Current limitations
- The app has no configured sign-in provider yet. Google OAuth requires provider credentials and an exact redirect allowlist; email OTP requires custom SMTP.
- No live Auth provider, protected route, migration, or policy was enabled by this implementation.
- Wire the guard only when a real authenticated route or persisted write is connected. Keep public browsing and local draft preview available.
