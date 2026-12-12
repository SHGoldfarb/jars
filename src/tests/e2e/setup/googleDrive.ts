import { test as base, type Request, type Route } from '@playwright/test';
import * as z from 'zod';

// Google, faked at the network boundary: the app runs its real code against a stand-in for
// Google's sign-in page and for the Drive API, and nothing in the app knows it is under test.
// Every test gets it, so no test ever reaches the real Google.

const GOOGLE_HOSTS = new Set(['accounts.google.com', 'www.googleapis.com']);

export const FAKE_ACCOUNT_EMAIL = 'someone@example.com';

// What Google's sign-in page sends back, as the real one does: the browser goes to the app's
// redirect URI with the response in the fragment, `state` echoed and the scope asked for granted.
const SignInRequest = z.object({
  redirect_uri: z.url(),
  scope: z.string().min(1),
  state: z.string().min(1),
  login_hint: z.string().optional(),
});

const signInResponse = (request: z.infer<typeof SignInRequest>, outcome: SignInOutcome) => {
  const fields: Record<string, string> =
    outcome === 'grant'
      ? {
          access_token: 'fake-token',
          token_type: 'Bearer',
          expires_in: '3599',
          scope: request.scope,
          state: request.state,
        }
      : { error: 'access_denied', state: request.state };
  return `${request.redirect_uri}#${new URLSearchParams(fields).toString()}`;
};

const FolderMetadata = z.object({ name: z.string(), mimeType: z.string() });
const UploadMetadata = z.object({ name: z.string(), parents: z.tuple([z.string()]) });

export interface DriveFolder {
  id: string;
  name: string;
  mimeType: string;
}

export interface DriveUpload {
  folderId: string;
  name: string;
  contents: string;
}

type SignInOutcome = 'grant' | 'decline';

// The two parts of a `multipart/related` upload: the metadata, then the file's contents.
const readUpload = (request: Request): { metadata: unknown; contents: string } => {
  const boundary = /boundary=(.+)$/.exec(request.headers()['content-type'] ?? '')?.[1];
  const body = request.postDataBuffer()?.toString('utf8') ?? '';
  if (boundary === undefined) {
    throw new Error('The upload has no multipart boundary.');
  }
  const [, metadataPart = '', contentsPart = ''] = body.split(`--${boundary}`);
  const partBody = (part: string) => part.slice(part.indexOf('\r\n\r\n') + 4, -2);
  return { metadata: JSON.parse(partBody(metadataPart)), contents: partBody(contentsPart) };
};

const createGoogleDriveFake = () => {
  let signInOutcome: SignInOutcome = 'grant';
  let reachable = true;
  const signInHints: (string | undefined)[] = [];
  const requests: string[] = [];
  const folders: DriveFolder[] = [];
  const uploads: DriveUpload[] = [];

  const json = (route: Route, status: number, body: object) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

  const handle = async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    requests.push(`${request.method()} ${url.hostname}${url.pathname}`);

    if (url.hostname === 'accounts.google.com' && url.pathname === '/o/oauth2/v2/auth') {
      const signIn = SignInRequest.parse(Object.fromEntries(url.searchParams));
      signInHints.push(signIn.login_hint);
      // A page that forwards rather than a 302, which Playwright's WebKit cannot fulfill. The app
      // lands on the same URL either way.
      const target = JSON.stringify(signInResponse(signIn, signInOutcome));
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><script>location.replace(${target});</script>`,
      });
    }
    if (!reachable || url.hostname !== 'www.googleapis.com') {
      return route.abort('internetdisconnected');
    }

    if (request.method() === 'GET' && url.pathname === '/drive/v3/about') {
      return json(route, 200, { user: { emailAddress: FAKE_ACCOUNT_EMAIL } });
    }
    if (request.method() === 'POST' && url.pathname === '/drive/v3/files') {
      const metadata = FolderMetadata.parse(request.postDataJSON());
      const folder = { id: `folder-${(folders.length + 1).toString()}`, ...metadata };
      folders.push(folder);
      return json(route, 200, { id: folder.id });
    }
    if (request.method() === 'POST' && url.pathname === '/upload/drive/v3/files') {
      const { metadata, contents } = readUpload(request);
      const { name, parents } = UploadMetadata.parse(metadata);
      if (!folders.some((folder) => folder.id === parents[0])) {
        return json(route, 404, { error: { code: 404 } });
      }
      uploads.push({ folderId: parents[0], name, contents });
      return json(route, 200, { id: `file-${uploads.length.toString()}` });
    }
    return json(route, 400, { error: { code: 400 } });
  };

  return {
    handle,
    fake: {
      // What the user does on the next sign-in pages: grant access, or decline.
      setSignIn: (outcome: SignInOutcome) => {
        signInOutcome = outcome;
      },
      // An unreachable Drive: every Drive request fails as if offline.
      setReachable: (value: boolean) => {
        reachable = value;
      },
      // Every request to a Google host, in order, as `METHOD host/path`.
      requests: () => [...requests],
      // The account hint each sign-in was opened with, in order.
      signInHints: () => [...signInHints],
      folders: () => [...folders],
      uploads: () => [...uploads],
    },
  };
};

export type GoogleDriveFake = ReturnType<typeof createGoogleDriveFake>['fake'];

export const test = base.extend<{ googleDrive: GoogleDriveFake }>({
  // The app's service worker controls a page once it is reloaded, and in WebKit what it fetches
  // never reaches `page.route`: Google would be reached around the fake. No test is about the
  // service worker, so it is blocked for all of them.
  serviceWorkers: 'block',
  googleDrive: [
    async ({ page }, use) => {
      const google = createGoogleDriveFake();
      await page.route((url) => GOOGLE_HOSTS.has(url.hostname), google.handle);
      await use(google.fake);
    },
    { auto: true },
  ],
});
