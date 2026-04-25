import type { FastifyInstance } from 'fastify';

import { createDeployment, streamDeploymentLogs } from '../handlers/depl.handler.js';

export const deploymentRoutes = async (app: FastifyInstance) => {
  app.post('/', createDeployment);
  app.get('/:deploymentId/logs', streamDeploymentLogs);
};
