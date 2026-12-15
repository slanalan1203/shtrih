import 'dotenv/config';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import express from 'express';
import next from 'next';
import { startLocalTurn, stopLocalTurn } from './local-turn';
import { startNotifications } from './notifications';
import { seed } from './seed';
import { createAPI } from './api';
import { connectDB, disconnectDB } from './database';
import { startRealtime } from './realtime';

const port = Number(process.env.PORT || 3000);
const hostname = process.env.BIND_ADDRESS || '127.0.0.1';
const dev = process.argv.includes('--dev');
Object.assign(process.env, { NODE_ENV: dev ? 'development' : 'production' });
process.env.NEXT_TELEMETRY_DISABLED = '1';
process.umask(0o077);
const app = express();
app.disable('x-powered-by');
// Only enable with an isolated upstream and an edge which overwrites forwarding headers.
if (process.env.BEHIND_PROXY === 'true') app.set('trust proxy', 1);
const server = createServer(app);
const web = next({ dev, hostname, port, webpack: true });
async function main() {
  if (process.env.TEACHER_CODE_HASH && !/^[0-9a-f]{64}$/.test(process.env.TEACHER_CODE_HASH))
    throw new Error('Проверьте TEACHER_CODE_HASH.');
  if (process.env.TURN_SECRET && (!process.env.TURN_URL || process.env.TURN_SECRET.length < 32))
    throw new Error('Укажите TURN_URL и длинный случайный TURN_SECRET.');
  await connectDB();
  await seed();
  await web.prepare();
  await startLocalTurn(hostname);
  const { events, io } = startRealtime(server);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=(self)');
    res.setHeader(
      'Content-Security-Policy',
      "object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    );
    next();
  });
  // Serve the browser parser and matching worker from this installation. No CDN
  // or document upload is required, including for fonts and embedded scans.
  const pdfAssets = resolve('node_modules/pdfjs-dist');
  for (const name of ['pdf.min.mjs', 'pdf.worker.min.mjs', 'pdf.renderer.min.mjs']) {
    app.get('/vendor/pdfjs/' + name, (_req, res) => {
      res.type('application/javascript').sendFile(resolve(pdfAssets, 'legacy/build', name));
    });
  }
  for (const folder of ['cmaps', 'standard_fonts', 'iccs', 'wasm']) {
    app.use(
      '/vendor/pdfjs/' + folder,
      express.static(resolve(pdfAssets, folder), { index: false, redirect: false }),
    );
  }
  const bot = {};
  app.use('/api', createAPI(events, bot));
  const stopNotifications = startNotifications(events, bot);
  const handle = web.getRequestHandler();
  app.use((req, res) => {
    void handle(req, res);
  });
  let closing = false;
  async function stop() {
    if (closing) return;
    closing = true;
    stopLocalTurn();
    await stopNotifications();
    await io.close();
    await web.close();
    await disconnectDB();
    process.exit(0);
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  server.once('error', async (e) => {
    await stopNotifications();
    console.error('Не удалось открыть порт ' + port + '. ' + e.message);
    stopLocalTurn();
    await web.close();
    await disconnectDB();
    process.exit(1);
  });
  server.listen(port, hostname, () =>
    console.log('Штрих · ' + (process.env.APP_ORIGIN || 'http://' + hostname + ':' + port)),
  );
}
main().catch(async (e) => {
  console.error(e);
  stopLocalTurn();
  await disconnectDB();
  process.exitCode = 1;
});
