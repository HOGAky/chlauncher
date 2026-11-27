/**
 * @file index.js
 * Production entry point for the licensing backend.
 *
 * Boots the Fastify app on the configured host/port and starts the hourly
 * subscription-expiry sweeper. Graceful shutdown is handled by Fastify's
 * own signal handling (the `onClose` hook closes the database).
 */

// Runtime floor: `node:sqlite` needs Node >= 22.13 (unflagged there).
// Static imports would crash with a cryptic ERR_UNKNOWN_BUILTIN_MODULE
// before any check could run — so this gate runs first and the app
// modules load dynamically after it.
const [maj, min] = process.versions.node.split('.').map(Number);
if (maj < 22 || (maj === 22 && min < 13)) {
  console.error(
    `[startup] FATAL: Node >= 22.13 required for node:sqlite — ` +
      `running ${process.versions.node}. Upgrade Node (see .nvmrc).`
  );
  process.exit(1);
}

const { buildApp } = await import('./app.js');
const { config } = await import('./config.js');
const { startExpirySweeper } = await import('./subscriptions.js');
const { sweepUploadTemps } = await import('./build_store.js');

const { app, db } = await buildApp({
  databasePath: config.databasePath,
  logger: true,
});

startExpirySweeper(db);
sweepUploadTemps();

// Graceful shutdown: stop accepting new requests, drain in-flight ones
// (payments/uploads finish or the client retries), then close SQLite.
let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  app.log.info({ signal }, 'shutting down');
  try {
    await app.close(); // onClose hook closes the db
    process.exit(0);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

try {
  await app.listen({ port: config.port, host: config.host });
  app.log.info(`licensing server ready on http://${config.host}:${config.port}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
