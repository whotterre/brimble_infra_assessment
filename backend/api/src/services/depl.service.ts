import type { CreateDeploymentCommand } from '../dto/depl.dto.js';
import { AppError } from '../errors/app.error.js';
import type { DeploymentStatus } from '../generated/prisma/enums.js';
import type {
    CreateDeploymentPersistenceInput,
    DeploymentLogType,
    DeploymentEntity,
    DeploymentRepositoryPort,
} from '../repositories/depl.repository.js';
import fs from "node:fs";
import process from "node:process";
import { execa } from "execa";
import path from 'node:path';
import { deploymentLogRelay } from '../utils/logRelayer.js';

const RAILPACK_TIMEOUT_MS = 10 * 60 * 1000;

export class DeploymentService {
    constructor(private readonly deploymentRepository: DeploymentRepositoryPort) { }
   
    private async persistAndPublish(
        deploymentId: string,
        type: DeploymentLogType,
        message: string,
    ) {
        const normalizedMessage = String(message ?? '').trim();
        if (!normalizedMessage) {
            return;
        }

        // 1. File Persistence Logic
        // We store logs in a dedicated 'logs' directory
        const logDir = path.join(process.cwd(), 'logs');
        const logFilePath = path.join(logDir, `${deploymentId}.log`);

        try {
            // Ensure the logs directory exists
            if (!fs.existsSync(logDir)) {
                fs.mkdirSync(logDir, { recursive: true });
            }

            // Append the log line with a timestamp for better debugging
            const timestamp = new Date().toISOString();
            const logLine = `[${timestamp}] [${type.toUpperCase()}] ${normalizedMessage}\n`;
            
            // Using appendFileSync for simplicity in an assessment, 
            // or use promises: await fs.promises.appendFile(...)
            fs.appendFileSync(logFilePath, logLine);
        } catch (error) {
            console.error(`Failed to write log to file for ${deploymentId}:`, error);
        }

        // Keep this so the user sees the logs appearing in the browser in real-time
        deploymentLogRelay.publishLog(deploymentId, normalizedMessage);
    }


    private async debug(deploymentId: string, message: string) {
        await this.persistAndPublish(deploymentId, 'log', `[debug] ${message}`);
    }

    private normalizeInput(input: CreateDeploymentCommand): CreateDeploymentPersistenceInput {
        const name = input.name?.trim();
        const sourceType = input.sourceType?.trim().toLowerCase();
        const sourceUrl = input.sourceUrl?.trim();
        const sourceZipPath = input.sourceZipPath?.trim();

        if (!name || !sourceType) {
            throw new AppError('name and sourceType are required.', 400);
        }

        if (sourceType !== 'git' && sourceType !== 'zip') {
            throw new AppError('sourceType must be git or zip.', 400);
        }

        if (!input.creatorId) {
            throw new AppError('creatorId is required.', 400);
        }

        const sourceCount = Number(Boolean(sourceUrl)) + Number(Boolean(sourceZipPath));
        if (sourceCount === 0) {
            throw new AppError('Provide either sourceUrl or sourceZip.', 400);
        }

        if (sourceCount > 1) {
            throw new AppError('Provide only one source: sourceUrl or sourceZip.', 400);
        }

        const resolvedSourceUrl = sourceUrl ?? sourceZipPath;

        return {
            name,
            sourceType,
            ...(resolvedSourceUrl ? { sourceUrl: resolvedSourceUrl } : {}),
            creatorId: input.creatorId,
        };
    }

    async createDeployment(input: CreateDeploymentCommand) {
        const normalizedInput = this.normalizeInput(input);
        let deployment: DeploymentEntity;
        try {
            deployment = await this.deploymentRepository.createDeployment(normalizedInput);
        } catch (error) {
            const err = error as { code?: string };
            if (err?.code === 'P2003') {
                throw new AppError('Authenticated user no longer exists. Please log in again.', 401);
            }

            throw error;
        }
        await this.persistAndPublish(deployment.id, 'log', 'Deployment created. Pipeline queued.');
        void this.runPipeline(deployment).catch(async (error) => {
            await this.persistAndPublish(
                deployment.id,
                'log',
                `Unhandled pipeline rejection: ${error instanceof Error ? error.stack ?? error.message : String(error)}`,
            );
            try {
                await this.deploymentRepository.updateDeploymentRuntime(deployment.id, {
                    status: 'FAILED' as DeploymentStatus,
                });
            } catch (updateError) {
                console.error('Failed to update deployment status after unhandled rejection', updateError);
            }
            await this.persistAndPublish(deployment.id, 'status', 'FAILED');
        });

        return deployment;
    }

    private async runPipeline(deployment: DeploymentEntity) {
        const workDir = path.join(process.cwd(), "workspaces", deployment.id);
        fs.mkdirSync(workDir, { recursive: true });

        try {
            await this.debug(deployment.id, `pipeline start; workDir=${workDir}; sourceType=${deployment.sourceType}`);
            await this.persistAndPublish(deployment.id, 'log', 'Pipeline started. Preparing build environment.');
            await this.persistAndPublish(deployment.id, 'status', 'BUILDING');
            await this.deploymentRepository.updateDeploymentRuntime(deployment.id, {
                status: 'BUILDING' as DeploymentStatus,
            });

            await this.persistAndPublish(deployment.id, 'log', 'Preparing source workspace...');
            await this.prepareSourceWorkspace(deployment, workDir);

            await this.persistAndPublish(deployment.id, 'log', 'Running Railpack build with auto-detect...');
            await this.debug(deployment.id, 'about to start railpack build');
            const imageTag = await this.runRailpackBuild(deployment.id, workDir);
            await this.debug(deployment.id, `railpack build finished; imageTag=${imageTag}`);
            await this.persistAndPublish(deployment.id, 'status', 'DEPLOYING');
            await this.deploymentRepository.updateDeploymentRuntime(deployment.id, {
                imageTag,
                status: 'DEPLOYING' as DeploymentStatus,
            });

            await this.persistAndPublish(deployment.id, 'log', `Starting Docker runtime for image: ${imageTag}`);
            await this.debug(deployment.id, 'about to start docker runtime');
            const runtime = await this.startDockerRuntime(deployment.id, imageTag);
            await this.debug(deployment.id, `docker runtime started; containerId=${runtime.containerId}`);
            await this.deploymentRepository.updateDeploymentRuntime(deployment.id, {
                containerId: runtime.containerId,
                internalPort: runtime.internalPort,
                externalUrl: runtime.externalUrl,
                status: 'RUNNING' as DeploymentStatus,
            });
            await this.persistAndPublish(deployment.id, 'log', 'Runtime started successfully.');
            await this.persistAndPublish(deployment.id, 'status', 'RUNNING');

        } catch (err) {
            await this.persistAndPublish(deployment.id, 'log', err instanceof Error ? err.message : String(err));
            await this.debug(deployment.id, `pipeline failed; error=${err instanceof Error ? err.stack ?? err.message : String(err)}`);
            try {
                await this.deploymentRepository.updateDeploymentRuntime(deployment.id, {
                    status: 'FAILED' as DeploymentStatus,
                });
            } catch (updateError) {
                console.error('Failed to update deployment status to FAILED', updateError);
            }
            await this.persistAndPublish(deployment.id, 'status', 'FAILED');
        }
    }

    private async prepareSourceWorkspace(deployment: DeploymentEntity, workDir: string) {
        if (deployment.sourceType === 'git') {
            if (!deployment.sourceUrl) {
                throw new AppError('Git deployments require a sourceUrl.', 400);
            }

            const cloneChildProcess = execa('git', ['clone', '--depth', '1', deployment.sourceUrl, '.'], { cwd: workDir });

            await this.debug(deployment.id, 'git clone started');
            cloneChildProcess.once('exit', (exitCode, signal) => {
                void this.debug(deployment.id, `git clone exit; code=${exitCode ?? 'null'} signal=${signal ?? 'null'}`);
            });

            cloneChildProcess.stdout?.on('data', (data: string | Buffer) => {
                void this.persistAndPublish(deployment.id, 'log', String(data));
            });
            cloneChildProcess.stderr?.on('data', (data: string | Buffer) => {
                void this.persistAndPublish(deployment.id, 'log', String(data));
            });
            await cloneChildProcess;
            await this.debug(deployment.id, 'git clone completed');
            return;
        }

        if (deployment.sourceType === 'zip') {
            if (!deployment.sourceUrl) {
                throw new AppError('Zip deployments require an uploaded archive path.', 400);
            }

            const unZipChildProcess = execa('unzip', [deployment.sourceUrl, '-d', '.'], { cwd: workDir });

            await this.debug(deployment.id, 'unzip started');
            unZipChildProcess.once('exit', (exitCode, signal) => {
                void this.debug(deployment.id, `unzip exit; code=${exitCode ?? 'null'} signal=${signal ?? 'null'}`);
            });

            unZipChildProcess.stdout?.on('data', (data: string | Buffer) => {
                void this.persistAndPublish(deployment.id, 'log', String(data));
            });
            unZipChildProcess.stderr?.on('data', (data: string | Buffer) => {
                void this.persistAndPublish(deployment.id, 'log', String(data));
            });
            await unZipChildProcess;
            await this.debug(deployment.id, 'unzip completed');
            return;
        }

        throw new AppError(`Unsupported source type: ${deployment.sourceType}`, 400);
    }

    private async runRailpackBuild(deploymentId: string, workDir: string) {
        const railPackChildProcess = execa('railpack', ['build', '.'], {
            cwd: workDir,
            env: {
                ...process.env,
                BUILDKIT_HOST: 'tcp://buildkit:1234'
            },
            timeout: RAILPACK_TIMEOUT_MS,
        });
        let imageTag: string | null = null;

        await this.debug(deploymentId, `railpack started; timeoutMs=${RAILPACK_TIMEOUT_MS}`);
        railPackChildProcess.once('exit', (exitCode, signal) => {
            void this.debug(deploymentId, `railpack exit; code=${exitCode ?? 'null'} signal=${signal ?? 'null'}`);
        });

        railPackChildProcess.stdout?.on('data', (data: string | Buffer) => {
            const output = String(data);
            void this.persistAndPublish(deploymentId, 'log', output);

            const match = output.match(/Image:\s*([\w\-\.\/:@]+)|naming to\s+([\w\-\.\/:@]+)/i);
            if (match) {
                imageTag = match[1] ?? match[2] ?? null;
            }
        });

        railPackChildProcess.stderr?.on('data', (data: string | Buffer) => {
            void this.persistAndPublish(deploymentId, 'log', String(data));
        });
        await railPackChildProcess;
        await this.debug(deploymentId, 'railpack completed, parsing image tag');

        if (!imageTag) {
            await this.debug(deploymentId, 'railpack completed without image tag');
            throw new AppError('Railpack did not emit an image tag.', 500);
        }

        return imageTag;
    }

    private async startDockerRuntime(deploymentId: string, imageTag: string) {
        const containerName = `deployment-${deploymentId}`;
        const dockerRun = execa('docker', ['run', '-d', '-P', '--name', containerName, imageTag]);

        await this.debug(deploymentId, `docker run started; containerName=${containerName}`);
        dockerRun.once('exit', (exitCode, signal) => {
            void this.debug(deploymentId, `docker run exit; code=${exitCode ?? 'null'} signal=${signal ?? 'null'}`);
        });

        dockerRun.stdout?.on('data', (data: string | Buffer) => {
            void this.persistAndPublish(deploymentId, 'log', String(data));
        });
        dockerRun.stderr?.on('data', (data: string | Buffer) => {
            void this.persistAndPublish(deploymentId, 'log', String(data));
        });

        const dockerRunResult = await dockerRun;
        const containerId = dockerRunResult.stdout.trim();

        await this.debug(deploymentId, `docker run completed; containerId=${containerId || 'empty'}`);

        if (!containerId) {
            throw new AppError('Docker did not return a container id.', 500);
        }

        await this.debug(deploymentId, `docker port lookup started; containerId=${containerId}`);
        const portMappingResult = await execa('docker', ['port', containerId]);
        const portLine = portMappingResult.stdout.split(/\r?\n/).find(Boolean) ?? '';
        const portMatch = portLine.match(/^(\d+)\/tcp\s*->\s*.*:(\d+)$/);

        await this.debug(deploymentId, `docker port lookup completed; output=${portLine || 'empty'}`);

        if (!portMatch) {
            return {
                containerId,
                internalPort: null,
                externalUrl: null,
            };
        }

        return {
            containerId,
            internalPort: Number(portMatch[1]),
            externalUrl: `http://localhost:${portMatch[2]}`,
        };
    }
}