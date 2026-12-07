/**
 * The path the waitlist form posts to. The Worker and the dev server both answer it. It lives
 * apart from the handler so the form's bundle leaves the Chute client out.
 */
export const WAITLIST_PATH = "/api/waitlist"
