import 'dotenv/config';
import { loadConfig } from './config/env.js';
import { connectDB, disconnectDB } from './config/db.js';
import { createRealtimeHttpServer } from './app.js';

async function main() {
  const config = loadConfig(process.env);
  await connectDB(config.mongoUri, config.mongoDbName);
  console.log('MongoDB connected.');

  const { httpServer, mode, close } = await createRealtimeHttpServer(config);

  httpServer.listen(config.port, config.host, () => {
    const displayHost = config.host === '0.0.0.0' ? 'localhost' : config.host;
    console.log(
      `Collab Rooms (${mode}) listening on http://${displayHost}:${config.port} (API, UI, and /ws)`
    );
    if (config.publicBaseUrl) {
      console.log(`Public base URL: ${config.publicBaseUrl}`);
    }
    if (config.allowedOrigins.length > 0) {
      console.log(`Allowed extra origins: ${config.allowedOrigins.join(', ')}`);
    }
  });

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, flushing collaborative rooms and shutting down...`);
    try {
      await close();
      await disconnectDB();
      console.log('Shutdown complete.');
      process.exit(0);
    } catch (error) {
      console.error('Error during shutdown:', error);
      process.exit(1);
    }
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error) => {
  console.error('Failed to start server:', error.message);
  process.exit(1);
});
