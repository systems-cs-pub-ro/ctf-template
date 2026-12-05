import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scan } from '../lib/challenges.mjs';
import { AppError } from '../lib/files.mjs';
import { createAuth } from './auth.mjs';
import {
  checkPost,
  download,
  readBody,
  securityHeaders,
  send,
  serveAsset,
} from './http.mjs';
import { Imports } from './imports.mjs';
import { Workspace } from './workspace.mjs';

function routesFor(workspace, imports, auth) {
  return new Map([
    ['GET /api/health', { public: true, run: () => ({ ok: true }) }],
    [
      'POST /api/login',
      {
        public: true,
        run: async ({ req, res }) => {
          auth.limitAttempts(req);
          return auth.login(res, (await readBody(req)).token);
        },
      },
    ],
    ['POST /api/logout', { run: ({ res, session }) => auth.logout(res, session) }],
    [
      'GET /api/session',
      {
        run: () => ({ ok: true, busy: workspace.busy, timezone: workspace.timezone }),
      },
    ],
    ['GET /api/challenges', { run: () => scan(workspace.root) }],
    [
      'POST /api/preview',
      { run: async ({ req }) => workspace.preview(await readBody(req)) },
    ],
    [
      'POST /api/pack',
      {
        status: 201,
        run: async ({ req }) => workspace.pack((await readBody(req)).token),
      },
    ],
    [
      'POST /api/import/start',
      {
        status: 201,
        run: async ({ req }) => imports.create(await readBody(req)),
      },
    ],
    [
      'POST /api/import/upload',
      {
        type: 'application/octet-stream',
        run: ({ req, params }) =>
          imports.upload(params.get('token'), params.get('path'), req),
      },
    ],
    [
      'POST /api/import/review',
      {
        run: async ({ req }) => imports.review((await readBody(req)).token),
      },
    ],
    [
      'POST /api/import/confirm',
      {
        status: 201,
        run: async ({ req }) => imports.confirm((await readBody(req)).token),
      },
    ],
    [
      'POST /api/import/cancel',
      {
        run: async ({ req }) => imports.cancel((await readBody(req)).token),
      },
    ],
    [
      'POST /api/challenge/delete',
      {
        run: async ({ req }) => workspace.removeChallenge((await readBody(req)).id),
      },
    ],
    [
      'POST /api/check',
      {
        run: async ({ req }) => workspace.checkBatch((await readBody(req)).folder),
      },
    ],
    ['GET /api/batches', { run: () => workspace.batches() }],
    ['GET /api/inspect', { run: ({ params }) => workspace.inspect(params.get('path')) }],
    [
      'GET /api/history',
      {
        run: async () =>
          (await workspace.operations()).filter((op) => op.type !== 'undo'),
      },
    ],
    ['GET /api/logs', { run: () => workspace.logs() }],
    [
      'POST /api/delete',
      {
        run: async ({ req }) => workspace.remove((await readBody(req)).path),
      },
    ],
    [
      'POST /api/undo',
      { run: async ({ req }) => workspace.undo((await readBody(req)).id) },
    ],
    [
      'GET /api/download',
      { run: ({ params, res }) => download(workspace, res, params.get('path')) },
    ],
  ]);
}

async function respondWithError(workspace, res, error) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const status = error.status || (error.code === 'ENOENT' ? 404 : 500);
  if (status >= 500) {
    console.error(error);
    await workspace.log({ type: 'error', message: error.message }).catch(() => {});
  }
  let message = error.status
    ? error.message
    : 'Internal error. Check docker compose logs.';
  if (status === 404) message = 'File or resource not found.';
  send(res, status, { error: message });
}

process.umask(0o022);

export async function createApplication(options = {}) {
  const root = path.resolve(options.root || process.env.CTF_WORKSPACE || process.cwd());
  const workspace = new Workspace(root, {
    timezone: options.timezone || process.env.TZ || 'UTC',
  });
  await workspace.init();
  const imports = new Imports(workspace);
  await imports.init();
  const auth = await createAuth(
    workspace.state,
    options.token || process.env.CTF_ACCESS_TOKEN,
  );
  const routes = routesFor(workspace, imports, auth);

  const server = http.createServer(async (req, res) => {
    securityHeaders(res);
    try {
      const { pathname, searchParams } = new URL(req.url, 'http://localhost');
      if (!pathname.startsWith('/api/')) return await serveAsset(req, res, pathname);
      if (!['GET', 'POST'].includes(req.method))
        throw new AppError('Method not allowed.', 405);

      const route = routes.get(`${req.method} ${pathname}`);
      if (req.method === 'POST') checkPost(req, route?.type || 'application/json');
      const session = route?.public ? undefined : auth.requireSession(req);
      if (!route) throw new AppError('Endpoint not found.', 404);

      const result = await route.run({ req, res, session, params: searchParams });
      if (!res.headersSent) send(res, route.status || 200, result);
    } catch (error) {
      await respondWithError(workspace, res, error);
    }
  });
  server.requestTimeout = 300000;
  server.headersTimeout = 10000;
  return { server, workspace };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { server } = await createApplication();
  const port = Number(process.env.PORT || 8080);
  const bind = process.env.CTF_HTTP_BIND || '127.0.0.1';
  server.listen(port, bind, () =>
    console.log(`CTF Author: listening on ${bind}:${port}`),
  );
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => {
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(1), 10000).unref();
    });
  }
}
