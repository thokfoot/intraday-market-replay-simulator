import app from './app';
import { config } from './config';

const server = app.listen(config.port, () => {
  console.log(JSON.stringify({
    level: 'info',
    msg: `Backend listening on port ${config.port}`,
    env: config.nodeEnv,
  }));
});

process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
});
process.on('SIGINT', () => {
  server.close(() => process.exit(0));
});