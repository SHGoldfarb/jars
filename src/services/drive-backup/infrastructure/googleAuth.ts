import * as z from 'zod';
import { redirectToSignIn, takeSignInRedirect } from 'src/lib/googleOAuth';
import type { AuthResult, DriveBackupAction, GoogleAuth } from '../domain/ports';
import type { DriveBackupConfig } from './config';

// Only files and folders the app creates itself, which is all a backup needs.
const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

// A token this close to expiring could lapse mid-upload, so the user signs in again instead.
const EXPIRY_MARGIN_MS = 60 * 1000;

// Google sends the page back to Settings, so the card is on screen while the backup finishes.
// Every origin the app is served from needs this URL listed as an authorized redirect URI.
const redirectUri = () =>
  new URL('settings', `${window.location.origin}${import.meta.env.BASE_URL}`).href;

// What survives the trip to Google: the request's `state` and the action it is for. Not the
// token, which only ever lives in memory. `localStorage` rather than `sessionStorage`: an
// installed app on iOS signs in from a Safari sheet, and the session's storage is not certain to
// make it back.
const PENDING_KEY = 'jars.driveBackup.pendingSignIn';

const PendingSignIn = z.object({
  state: z.string().min(1),
  action: z.enum(['connect', 'backUpNow']) satisfies z.ZodType<DriveBackupAction>,
});

type PendingSignIn = z.infer<typeof PendingSignIn>;

// Storage can throw (blocked site data, some private modes). A sign-in that can't be remembered
// can't be finished, so a failed write is reported; a failed read is treated as nothing pending.
const savePending = (pending: PendingSignIn): boolean => {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
    return true;
  } catch (failure) {
    console.error('Could not remember the Google sign-in:', failure);
    return false;
  }
};

const takePending = (): PendingSignIn | null => {
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    localStorage.removeItem(PENDING_KEY);
    if (raw === null) {
      return null;
    }
    const pending = PendingSignIn.safeParse(JSON.parse(raw));
    return pending.success ? pending.data : null;
  } catch (failure) {
    console.error('Could not read the pending Google sign-in:', failure);
    return null;
  }
};

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

// The token lives in this closure for the page's life and nowhere else: never in storage, never
// in a log. Reloading the app forgets it, and the next click signs in again.
export const createGoogleAuth = ({ clientId }: DriveBackupConfig): GoogleAuth => {
  let cached: CachedToken | null = null;

  // Read as soon as the app starts, so the token is out of the address bar before anything else
  // looks at it. A response whose `state` is not the one this app sent is ignored: it is not a
  // sign-in the user started here.
  const readRedirect = (): { action: DriveBackupAction; auth: AuthResult } | null => {
    const redirect = takeSignInRedirect(DRIVE_FILE_SCOPE);
    if (redirect === null) {
      return null;
    }
    const pending = takePending();
    if (pending?.state !== redirect.state) {
      console.error('Ignoring a Google sign-in this app did not ask for.');
      return null;
    }

    const { response } = redirect;
    switch (response.kind) {
      case 'ok':
        cached = { accessToken: response.accessToken, expiresAtMs: response.expiresAtMs };
        return { action: pending.action, auth: { kind: 'ok', accessToken: response.accessToken } };
      case 'cancelled':
        return { action: pending.action, auth: { kind: 'cancelled' } };
      case 'failed':
        return { action: pending.action, auth: { kind: 'unavailable' } };
    }
  };
  let redirect = readRedirect();

  const authorize: GoogleAuth['authorize'] = (action, hint) => {
    if (cached !== null && cached.expiresAtMs - Date.now() > EXPIRY_MARGIN_MS) {
      return { kind: 'ok', accessToken: cached.accessToken };
    }

    const state = crypto.randomUUID();
    if (!savePending({ state, action })) {
      return { kind: 'unavailable' };
    }
    redirectToSignIn({
      clientId,
      redirectUri: redirectUri(),
      scope: DRIVE_FILE_SCOPE,
      state,
      loginHint: hint,
    });
    return { kind: 'redirecting' };
  };

  const takeRedirect = () => {
    const taken = redirect;
    redirect = null;
    return taken;
  };

  const discardToken = () => {
    cached = null;
  };

  return { authorize, takeRedirect, discardToken };
};
