// Minimal typings for the Google Identity Services token client.
interface GoogleTokenResponse {
  access_token?: string
  expires_in?: string | number
  error?: string
}

interface GoogleTokenClient {
  requestAccessToken(options?: { prompt?: string }): void
}

interface Window {
  google: {
    accounts: {
      oauth2: {
        initTokenClient(config: {
          client_id: string
          scope: string
          callback: (resp: GoogleTokenResponse) => void
          error_callback?: (err: { type?: string; message?: string }) => void
        }): GoogleTokenClient
        revoke(token: string, done: () => void): void
      }
    }
  }
}
