// Vercel entry point: every /api/* request comes here (see vercel.json). On a PC, server/src/index.js is used.
import { openDb } from '../server/src/db.js';
import { createApp } from '../server/src/app.js';

let app;
const start = async () => createApp(await openDb(), { serveClient: false });

export default async function handler(req, res) {
  try {
    app ??= start();
    (await app)(req, res);
  } catch (err) {
    app = undefined; // try again on the next request
    console.error('Could not start:', err.message);
    res.statusCode = 503;
    res.setHeader('content-type', 'application/json');
    res.end('{"error":"unavailable"}');
  }
}
