// Runs the webview locally against src/server/local-api.ts: the real game rules
// and simulator, in-memory storage. For fast UI work without a Devvit
// playtest. Open http://localhost:5174/game.html or /splash.html.
//
//   pnpm --filter @arena/reddit local          (from the repo root)
//   ?as=<name> pretends to be another player; ?as= logs out.
//   ?shift=<days> moves the clock, e.g. ?shift=-1 plays yesterday.
//   ?post=<day> pretends the game was opened from that day's (older) post.
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const port = Number(process.env.PORT ?? 5174);

/** Serves /api from local-api.ts, reloaded on change by Vite. */
function localApi() {
  return {
    name: 'hold-local-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        if (!url.pathname.startsWith('/api/')) return next();
        let body = '';
        for await (const chunk of req) body += chunk;
        const referer = new URL(req.headers.referer ?? 'http://localhost/', 'http://localhost');
        const who = referer.searchParams.has('as') ? (referer.searchParams.get('as') ?? '') : 'you';
        const shiftDays = Number(referer.searchParams.get('shift') ?? 0) || 0;
        const api = await server.ssrLoadModule(`${appRoot}src/server/local-api.ts`);
        const postDay = Number(referer.searchParams.get('post') ?? 0) || 0;
        const out = await api.handle(req.method ?? 'GET', url.pathname, body, who, Date.now() + shiftDays * 86_400_000, postDay);
        res.statusCode = out.status;
        res.setHeader('content-type', 'application/json');
        res.end(out.body);
      });
    },
  };
}

const server = await createServer({
  configFile: false,
  root: `${appRoot}src/client`,
  css: { postcss: appRoot },
  plugins: [react(), localApi()],
  server: { port, strictPort: true, fs: { allow: [`${appRoot}../..`] } },
});
await server.listen();
server.printUrls();
