/**
 * Keeps the UI synchronized with the Supabase Auth session.
 * Subscribe before the initial user lookup so auth events cannot be missed.
 */
export function watchAuthSession(authService, onChange) {
  if (!authService || typeof authService.getCurrentUser !== "function"
    || typeof authService.onAuthStateChange !== "function"
    || typeof onChange !== "function") {
    throw new TypeError("Auth service and state callback are required.");
  }

  let stopped = false;
  let receivedAuthEvent = false;
  let unsubscribe = () => {};
  const publish = (user, status = user ? "signed-in" : "signed-out") => {
    if (!stopped) onChange(Object.freeze({ status, user: user ?? null }));
  };

  publish(null, "loading");
  unsubscribe = authService.onAuthStateChange((_event, session) => {
    receivedAuthEvent = true;
    publish(session?.user ?? null);
  });

  Promise.resolve()
    .then(() => authService.getCurrentUser())
    .then(user => {
      if (!receivedAuthEvent) publish(user);
    })
    .catch(() => {
      if (!receivedAuthEvent) publish(null, "error");
    });

  return () => {
    if (stopped) return;
    stopped = true;
    unsubscribe();
  };
}
