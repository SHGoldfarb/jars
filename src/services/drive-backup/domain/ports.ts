import type { DriveBackupState } from './state';

export interface DriveBackupStateRepository {
  get(): Promise<DriveBackupState>;
  save(state: DriveBackupState): Promise<void>;
}

// What a click asked for. A sign-in leaves the page, so the action is remembered across it and
// carried out when the page comes back.
export type DriveBackupAction = 'connect' | 'backUpNow';

export type AuthResult =
  | { kind: 'ok'; accessToken: string }
  | { kind: 'cancelled' }
  | { kind: 'unavailable' };

export interface GoogleAuth {
  // A token from earlier in this page's life, if it is still good. Otherwise the page leaves for
  // Google's sign-in and the result is `redirecting`; the sign-in's outcome arrives with the next
  // load, through `takeRedirect`. `unavailable` when the action could not be remembered.
  authorize(
    action: DriveBackupAction,
    hint?: string
  ): { kind: 'ok'; accessToken: string } | { kind: 'redirecting' } | { kind: 'unavailable' };
  // The outcome of the sign-in this page load returned from, with the action that asked for it.
  // Handed out once: `null` afterwards, and when this load is not a return from a sign-in.
  takeRedirect(): { action: DriveBackupAction; auth: AuthResult } | null;
  // For a token Drive has rejected: the next `authorize` signs in again.
  discardToken(): void;
}
