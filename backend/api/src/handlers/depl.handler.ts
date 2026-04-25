import type { FastifyReply, FastifyRequest } from 'fastify';

import { AppError } from '../errors/app.error.js';
import { deploymentLogRelay } from '../utils/logRelayer.js';
import { parseDeploymentMultipartInput } from '../infra/multipart/depl.multipart.js';
import { DeploymentRepository } from '../repositories/depl.repository.js';
import { AuthError, AuthService } from '../services/auth.service.js';
import { DeploymentService } from '../services/depl.service.js';

const authService = new AuthService();
const deploymentRepository = new DeploymentRepository();
const deploymentService = new DeploymentService(deploymentRepository);

const getAuthenticatedUserId = (request: FastifyRequest) => {
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        throw new AuthError('Missing bearer token.', 401);
    }

    const token = authHeader.replace('Bearer ', '').trim();
    if (!token) {
        throw new AuthError('Missing bearer token.', 401);
    }

    const { userId } = authService.verifyAccessToken(token);
    return userId;
};

export const createDeployment = async (
    request: FastifyRequest,
    reply: FastifyReply,
) => {
    try {
        const userId = getAuthenticatedUserId(request);
        await authService.getMe(userId);
        const multipartInput = await parseDeploymentMultipartInput(request);

        const deployment = await deploymentService.createDeployment({
            creatorId: userId,
            name: multipartInput.name,
            sourceType: multipartInput.sourceType,
            sourceUrl: multipartInput.sourceUrl,
            sourceZipPath: multipartInput.sourceZipPath,
        });

        return reply.status(201).send({
            deployment,
            uploadedZip: multipartInput.sourceZipFilename ?? null,
        });
    } catch (error) {
        if (error instanceof AuthError || error instanceof AppError) {
            return reply.status(error.statusCode).send({ message: error.message });
        }

        request.log.error(error);
        return reply.status(500).send({ message: 'Internal server error.' });
    }
};

export const streamDeploymentLogs = async (
    request: FastifyRequest<{ Params: { deploymentId: string } }>,
    reply: FastifyReply,
) => {
    try {
        const userId = getAuthenticatedUserId(request);
        const deploymentId = request.params.deploymentId?.trim();

        if (!deploymentId) {
            throw new AppError('deploymentId is required.', 400);
        }

        const deployment = await deploymentRepository.findDeploymentForCreator(deploymentId, userId);
        if (!deployment) {
            throw new AppError('Deployment not found.', 404);
        }

        const recentLogRows = await deploymentRepository.getDeploymentLogs(deploymentId, 500);

        reply.raw.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            'Connection': 'keep-alive',
            'X-Accel-Buffering': 'no', 
        });

        // Helper to safely write events to the stream
        const writeEvent = (eventType: string, payload: object) => {
            if (reply.raw.writableEnded || !reply.raw.writable) {
                return;
            }

            try {
                reply.raw.write(`event: ${eventType}\n`);
                reply.raw.write(`data: ${JSON.stringify(payload)}\n\n`);
            } catch (err) {
                request.log.error({ err }, 'Failed to write to SSE stream');
            }
        };

        // Initial connection event
        writeEvent('connected', { deploymentId });

        const recentEvents = recentLogRows.map((row) => ({
            type: row.type,
            deploymentId: row.deploymentId,
            message: row.message,
            timestamp: row.createdAt.toISOString(),
        }));

        for (const event of recentEvents) {
            writeEvent(event.type, event);
        }

        // 5. Subscribe to Live Updates
        const unsubscribe = deploymentLogRelay.subscribe(deploymentId, (event) => {
            writeEvent(event.type, event);
        });

        // 6. Keep-Alive (Ping)
        const keepAlive = setInterval(() => {
            if (!reply.raw.writableEnded && reply.raw.writable) {
                reply.raw.write(': ping\n\n');
            }
        }, 15000);

        request.raw.on('close', () => {
            clearInterval(keepAlive);
            unsubscribe();

            if (!reply.raw.writableEnded) {
                reply.raw.end();
            }
        });

        return reply.hijack();

    } catch (error) {
        if (reply.raw.headersSent || reply.sent) {
            request.log.error({ error }, 'Error occurred during active SSE stream');
            
            if (!reply.raw.writableEnded) {
                try {
                    reply.raw.write(`event: error\ndata: ${JSON.stringify({ message: 'Internal stream error' })}\n\n`);
                    reply.raw.end();
                } catch (writeErr) {
                }
            }
            return; 
        }

        // Standard error handling for pre-stream failures
        if (error instanceof AuthError || error instanceof AppError) {
            return reply.status(error.statusCode).send({ 
                status: 'error',
                message: error.message 
            });
        }

        request.log.error(error);
        return reply.status(500).send({ 
            status: 'error',
            message: 'Internal server error.' 
        });
    }
};