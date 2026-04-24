import type { FastifyInstance } from 'fastify';

import { loginHandler, meHandler, signupHandler } from '../handlers/auth.handler.js';

export const authRoutes = async (app: FastifyInstance) => {
  app.post('/signup', signupHandler);
  app.post('/login', loginHandler);
  app.get('/me', meHandler);
};
