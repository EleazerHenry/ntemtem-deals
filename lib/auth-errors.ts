/** Error codes passed from NextAuth authorize() to the login form. */
export const SERVICE_UNAVAILABLE = "service-unavailable";
/** Too many sign-in attempts for this email or network — try again later. */
export const RATE_LIMITED = "rate-limited";
/** Password was right; this account also needs its two-step code (show the code step). */
export const TWO_FACTOR_REQUIRED = "two-factor-required";
/** The two-step code (or backup code) was wrong, expired or already used. */
export const TWO_FACTOR_INVALID = "two-factor-invalid";
