import multipart from '@fastify/multipart';
import fastify from 'fastify';
import cors from '@fastify/cors'

import { env } from './infra/env.js';
import { authRoutes } from './routes/auth.routes.js';
import { deploymentRoutes } from './routes/depl.routes.js';

const app = fastify({ logger: true });
app.register(cors, {
  
})
app.get('/health', async () => ({ status: 'ok' }));
app.register(multipart, {
  limits: {
    files: 1,
    fileSize: 50 * 1024 * 1024, // 50 MB limit
  },
});
app.register(authRoutes, { prefix: '/auth' });
app.register(deploymentRoutes, { prefix: '/deployments' });

const start = async () => {
  try {
    await app.listen({ port: env.PORT, host: '0.0.0.0' });
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }
};

start();