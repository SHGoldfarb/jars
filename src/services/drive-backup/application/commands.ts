import type { accountEmail, createFolder, DriveResult, uploadFile } from 'src/lib/googleDrive';
import type { dataManagement } from 'src/services/data-management';
import type {
  AuthResult,
  DriveBackupAction,
  DriveBackupStateRepository,
  GoogleAuth,
} from '../domain/ports';
import type { DriveBackupConnection, DriveBackupStatus } from '../domain/state';

const FOLDER_NAME = 'jars';

const BACKUP_MIME_TYPE = 'application/json';

// What a click ends in. `ok` carries the new status, so the card updates without reading again.
// `redirecting` means the page is leaving for Google's sign-in.
export type DriveBackupResult =
  | { kind: 'ok'; status: Extract<DriveBackupStatus, { kind: 'upToDate' }> }
  | { kind: 'redirecting' }
  | { kind: 'cancelled' }
  | { kind: 'unavailable' };

const REDIRECTING: DriveBackupResult = { kind: 'redirecting' };
const CANCELLED: DriveBackupResult = { kind: 'cancelled' };
const UNAVAILABLE: DriveBackupResult = { kind: 'unavailable' };

export const createDriveBackupCommands = (deps: {
  state: DriveBackupStateRepository;
  auth: GoogleAuth;
  drive: {
    createFolder: typeof createFolder;
    uploadFile: typeof uploadFile;
    accountEmail: typeof accountEmail;
  };
  backups: Pick<typeof dataManagement.commands, 'createBackup'>;
}) => {
  // One backup at a time: a second click while one is running gets the same outcome, and uploads
  // nothing twice.
  let inFlight: Promise<DriveBackupResult> | null = null;
  const singleFlight = (run: () => Promise<DriveBackupResult>): Promise<DriveBackupResult> => {
    inFlight ??= run().finally(() => {
      inFlight = null;
    });
    return inFlight;
  };

  // A token Drive rejects is dropped, so the next click signs in again. Signing in now would leave
  // the page without the user asking to. A folder still missing after it was just created is
  // nothing a retry in this click can fix either.
  const driveFailed = (
    result: Exclude<DriveResult<unknown>, { kind: 'ok' }>
  ): DriveBackupResult => {
    if (result.kind === 'unauthorized') {
      deps.auth.discardToken();
    }
    return UNAVAILABLE;
  };

  const notAuthorized = (auth: Exclude<AuthResult, { kind: 'ok' }>): DriveBackupResult =>
    auth.kind === 'cancelled' ? CANCELLED : UNAVAILABLE;

  // Uploads the backup into the connection's folder. A folder that is gone (deleted, or emptied
  // from the trash) is replaced once: the new folder is stored as soon as it exists, so a failed
  // retry doesn't leave the next click to create yet another one.
  const upload = async (
    accessToken: string,
    connection: DriveBackupConnection
  ): Promise<DriveBackupResult> => {
    const backup = await deps.backups.createBackup();
    const file = {
      fileName: backup.fileName,
      contents: backup.contents,
      mimeType: BACKUP_MIME_TYPE,
    };

    let current = connection;
    let uploaded = await deps.drive.uploadFile(accessToken, {
      ...file,
      folderId: current.folderId,
    });
    if (uploaded.kind === 'notFound') {
      const folder = await deps.drive.createFolder(accessToken, FOLDER_NAME);
      if (folder.kind !== 'ok') {
        return driveFailed(folder);
      }
      current = { ...current, folderId: folder.value.id };
      await deps.state.save(current);
      uploaded = await deps.drive.uploadFile(accessToken, { ...file, folderId: current.folderId });
    }

    if (uploaded.kind !== 'ok') {
      return driveFailed(uploaded);
    }

    const atISO = new Date().toISOString();
    await deps.state.save({ ...current, lastBackup: { atISO, fingerprint: backup.fingerprint } });
    return {
      kind: 'ok',
      status: { kind: 'upToDate', accountEmail: current.accountEmail, lastBackupAtISO: atISO },
    };
  };

  // Reads the account, creates the `jars` folder, stores the connection, then uploads the first
  // backup. The email is read first so a failure there leaves no empty folder behind, and the
  // connection is stored before the upload, so a failed first upload leaves a backup that is due
  // into the same folder rather than a second folder on the next try.
  const connect = async (accessToken: string): Promise<DriveBackupResult> => {
    const email = await deps.drive.accountEmail(accessToken);
    if (email.kind !== 'ok') {
      return driveFailed(email);
    }
    const folder = await deps.drive.createFolder(accessToken, FOLDER_NAME);
    if (folder.kind !== 'ok') {
      return driveFailed(folder);
    }

    const connection: DriveBackupConnection = {
      status: 'connected',
      folderId: folder.value.id,
      accountEmail: email.value,
      lastBackup: null,
    };
    await deps.state.save(connection);
    return upload(accessToken, connection);
  };

  // Uploads whether or not a backup is due: the click is the user's decision.
  const backUpNow = async (accessToken: string): Promise<DriveBackupResult> => {
    const state = await deps.state.get();
    if (state.status === 'disconnected') {
      return UNAVAILABLE;
    }
    return upload(accessToken, state);
  };

  const run = (action: DriveBackupAction, accessToken: string): Promise<DriveBackupResult> =>
    action === 'connect' ? connect(accessToken) : backUpNow(accessToken);

  // With a token from earlier in this page's life the action runs now. Without one the page
  // leaves for Google's sign-in, and `resume` runs the action when it comes back.
  const start = (action: DriveBackupAction, hint?: string): Promise<DriveBackupResult> =>
    singleFlight(async () => {
      const auth = deps.auth.authorize(action, hint);
      switch (auth.kind) {
        case 'ok':
          return run(action, auth.accessToken);
        case 'redirecting':
          return REDIRECTING;
        case 'unavailable':
          return UNAVAILABLE;
      }
    });

  return {
    connect: (): Promise<DriveBackupResult> => start('connect'),
    // The hint is the account email the card already shows, so Google preselects it.
    backUpNow: (hint: string): Promise<DriveBackupResult> => start('backUpNow', hint),
    // Finishes the action a sign-in left the page for. `null`, without waiting, when this page
    // load is not the return from one, or when it was already finished.
    resume: (): Promise<DriveBackupResult> | null => {
      const redirect = deps.auth.takeRedirect();
      if (redirect === null) {
        return null;
      }
      const { action, auth } = redirect;
      return singleFlight(async () =>
        auth.kind === 'ok' ? run(action, auth.accessToken) : notAuthorized(auth)
      );
    },
  };
};
