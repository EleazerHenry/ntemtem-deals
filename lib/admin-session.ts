// Admin sign-ins last 7 days from the moment of signing in (not extended by
// activity): it's the account that runs a money-handling store. Customers keep
// the normal 30-day session. Used by both proxy.ts and lib/dal.ts.
export const ADMIN_SESSION_SECONDS = 7 * 24 * 60 * 60;

/** signedInAt is seconds since epoch, set when the token is first issued. */
export function adminSessionFresh(signedInAt: number | undefined, now = Date.now()) {
  return !!signedInAt && now / 1000 - signedInAt < ADMIN_SESSION_SECONDS;
}
