import fastify from 'fastify';

import { env } from './infra/env.js';
import { authRoutes } from './routes/auth.routes.js';

const app = fastify({ logger: true });

app.get('/health', async () => ({ status: 'ok' }));
app.register(authRoutes, { prefix: '/auth' });

const start = async () => {
  try {
    await app.listen({ port: env.PORT, host: '0.0.0.0' });
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }
};

start();