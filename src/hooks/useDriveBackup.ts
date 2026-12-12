import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { driveBackup, type DriveBackupResult } from 'src/services/drive-backup';

const STATUS_KEY = ['driveBackup.status'];

const RESUME_KEY = ['driveBackup.resume'];

const UNAVAILABLE_MESSAGE = "Couldn't reach Google Drive. Try again when you're online.";

const FAILED_MESSAGE = 'The backup to Google Drive could not be completed.';

// `null` in a build without a Google client id: there is no Drive backup to show.
export const useDriveBackup = () => {
  const queryClient = useQueryClient();

  // Recomputed every time Settings opens: the data can only change while Settings is closed.
  const { data: status } = useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => driveBackup?.queries.status(new Date()) ?? null,
    enabled: driveBackup !== null,
  });

  const settle = async (running: Promise<DriveBackupResult>): Promise<DriveBackupResult> => {
    try {
      const result = await running;
      if (result.kind === 'ok') {
        queryClient.setQueryData(STATUS_KEY, result.status);
      }
      return result;
    } catch (failure) {
      // Google's failures come back as values, so a throw is the app's own storage failing.
      console.error('Failed to back up to Google Drive:', failure);
      throw failure;
    }
  };

  // Settings is where Google's sign-in returns to, so this is where the action that left for it
  // is finished. A query rather than an effect, so Strict Mode's second mount shares the first
  // one's run instead of losing track of it. The service hands the sign-in out once: any later
  // run finds nothing and settles `null`.
  const resumed = useQuery({
    queryKey: RESUME_KEY,
    queryFn: () => {
      const running = driveBackup?.commands.resume() ?? null;
      return running === null ? null : settle(running);
    },
    enabled: driveBackup !== null,
    retry: false,
  });

  // Takes a command already started, so a click starts it with nothing in between. `redirecting`
  // settles at once: a page the browser restores on Back must not keep its buttons disabled.
  const clicked = useMutation({ mutationFn: settle });

  if (driveBackup === null) {
    return null;
  }
  const { commands } = driveBackup;

  // What the card reports is the latest run: a click once there has been one.
  const latest = clicked.isIdle ? resumed : clicked;

  return {
    busy: clicked.isPending || resumed.isFetching,
    status: status ?? null,
    error: latest.isError
      ? FAILED_MESSAGE
      : latest.data?.kind === 'unavailable'
        ? UNAVAILABLE_MESSAGE
        : null,
    connect: () => {
      clicked.mutate(commands.connect());
    },
    backUpNow: (hint: string) => {
      clicked.mutate(commands.backUpNow(hint));
    },
  };
};
