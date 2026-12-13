/** Google OAuth client id. When empty the app runs in local-only mode. */
export const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim()

export const driveConfigured = GOOGLE_CLIENT_ID.length > 0
