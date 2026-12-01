// Rules for the one-time login codes sent by email.

/** How long a login code stays valid. */
export const LOGIN_CODE_TTL_MINUTES = 10;

/** Wrong guesses allowed on one code before it stops working. */
export const MAX_LOGIN_CODE_ATTEMPTS = 5;

/** Codes that can be sent to one email address per time window. */
export const MAX_LOGIN_CODES_PER_WINDOW = 3;
export const LOGIN_CODE_WINDOW_MINUTES = 15;

/** Requests allowed per IP address and per minute on the auth routes. */
export const LOGIN_REQUESTS_PER_MINUTE = 5;
export const VERIFY_REQUESTS_PER_MINUTE = 10;
export const AUTH_REQUESTS_PER_MINUTE = 10;

/**
 * Same answer whether or not the username and email match an account, so the
 * login form cannot be used to find out which accounts exist.
 */
export const LOGIN_CODE_SENT_MESSAGE =
  "If the username and email match an account, a login code has been sent.";
