import * as z from 'zod';

// Google's OAuth 2.0 sign-in for browser apps, as a full-page redirect: the page leaves for
// Google, and Google sends it back with an access token in the URL fragment. Knows nothing about
// Drive or backups. A redirect rather than Google's popup because an installed web app opens
// popups in a separate browser that has no way to hand the token back.

const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';

// Leaves the page. `state` comes back unchanged with the response, so the caller can tell a
// response to its own request from one it never asked for.
export const redirectToSignIn = ({
  clientId,
  redirectUri,
  scope,
  state,
  loginHint,
}: {
  clientId: string;
  redirectUri: string;
  scope: string;
  state: string;
  loginHint?: string;
}): void => {
  const url = new URL(AUTH_ENDPOINT);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'token',
    scope,
    state,
    ...(loginHint === undefined ? {} : { login_hint: loginHint }),
  }).toString();
  window.location.assign(url);
};

export type SignInResponse =
  | { kind: 'ok'; accessToken: string; expiresAtMs: number }
  | { kind: 'cancelled' }
  | { kind: 'failed' };

export interface SignInRedirect {
  state: string;
  response: SignInResponse;
}

// The fragment is whatever is in the address bar, so it is parsed rather than trusted.
const GrantedToken = z.object({
  access_token: z.string().min(1),
  expires_in: z.coerce.number().positive(),
  scope: z.string(),
  state: z.string().min(1),
});

const ErrorResponse = z.object({ error: z.string().min(1), state: z.string().min(1) });

// Declining is the user's choice, not a failure to report. So is unticking the scope on the
// consent screen, which grants a token that lacks it.
const toResponse = (fields: Record<string, string>, scope: string): SignInRedirect | null => {
  const token = GrantedToken.safeParse(fields);
  if (token.success) {
    const { access_token, expires_in, state } = token.data;
    return {
      state,
      response: token.data.scope.split(' ').includes(scope)
        ? // Counted from the page's return, so it errs late by the few seconds the round trip
          // took. Callers keep a margin before the expiry for that.
          { kind: 'ok', accessToken: access_token, expiresAtMs: Date.now() + expires_in * 1000 }
        : { kind: 'cancelled' },
    };
  }

  const error = ErrorResponse.safeParse(fields);
  if (!error.success) {
    return null;
  }
  if (error.data.error !== 'access_denied') {
    console.error('Google returned no access token:', error.data.error);
  }
  return {
    state: error.data.state,
    response: error.data.error === 'access_denied' ? { kind: 'cancelled' } : { kind: 'failed' },
  };
};

// Reads Google's response from the current URL, if this page load is the return from a sign-in,
// and removes it from the address bar so the token is not left in the history or in a bookmark.
// Any other fragment is left alone.
export const takeSignInRedirect = (scope: string): SignInRedirect | null => {
  const fields = Object.fromEntries(new URLSearchParams(window.location.hash.slice(1)));
  const redirect = toResponse(fields, scope);
  if (redirect !== null) {
    const { pathname, search } = window.location;
    window.history.replaceState(window.history.state, '', `${pathname}${search}`);
  }
  return redirect;
};
