/**
 * UX-level guard for future authenticated screens/actions.
 * Database RLS and server-side authorization remain the security boundary.
 */
export function createProtectedRouteGuard({ authService, onUnauthenticated } = {}) {
  if (!authService || typeof authService.getCurrentUser !== "function") {
    throw new TypeError("An Auth service is required.");
  }
  if (onUnauthenticated !== undefined && typeof onUnauthenticated !== "function") {
    throw new TypeError("onUnauthenticated must be a function.");
  }

  async function authorize() {
    const user = await authService.getCurrentUser();
    if (!user?.id) {
      onUnauthenticated?.();
      return Object.freeze({ allowed: false, user: null });
    }
    return Object.freeze({ allowed: true, user });
  }

  return Object.freeze({
    authorize,

    async run(action, ...args) {
      if (typeof action !== "function") throw new TypeError("A protected action is required.");
      const result = await authorize();
      if (!result.allowed) return Object.freeze({ allowed: false, value: undefined });
      const value = await action(...args);
      return Object.freeze({ allowed: true, value });
    },
  });
}
