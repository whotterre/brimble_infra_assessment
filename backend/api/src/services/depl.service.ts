import type { CreateDeploymentCommand } from '../dto/depl.dto.js';
import { AppError } from '../errors/app.error.js';
import type { DeploymentStatus } from '../generated/prisma/enums.js';
import type {
    CreateDeploymentPersistenceInput,
    DeploymentEntity,
    DeploymentRepositoryPort,
} from '../repositories/depl.repository.js';
import fs from "node:fs";
import process from "node:process";
import { execa } from "execa";
import path from 'node:path';
import { deploymentLogRelay } from '../utils/logRelayer.js';

export class DeploymentService {
    constructor(private readonly deploymentRepository: DeploymentRepositoryPort) { }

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
        deploymentLogRelay.publishLog(deployment.id, 'Deployment created. Pipeline queued.');
        void this.runPipeline(deployment);

        return deployment;
    }

    private async runPipeline(deployment: DeploymentEntity) {
        const workDir = path.join(process.cwd(), "workspaces", deployment.id);
        fs.mkdirSync(workDir, { recursive: true });

        try {
            deploymentLogRelay.publishLog(deployment.id, 'Pipeline started. Preparing build environment.');
            deploymentLogRelay.publishStatus(deployment.id, 'BUILDING');
            await this.deploymentRepository.updateDeploymentRuntime(deployment.id, {
                status: 'BUILDING' as DeploymentStatus,
            });

            deploymentLogRelay.publishLog(deployment.id, 'Preparing source workspace...');
            await this.prepareSourceWorkspace(deployment, workDir);

            deploymentLogRelay.publishLog(deployment.id, 'Running Railpack build with auto-detect...');
            const imageTag = await this.runRailpackBuild(deployment.id, workDir);
            deploymentLogRelay.publishStatus(deployment.id, 'DEPLOYING');
            await this.deploymentRepository.updateDeploymentRuntime(deployment.id, {
                imageTag,
                status: 'DEPLOYING' as DeploymentStatus,
            });

            deploymentLogRelay.publishLog(deployment.id, `Starting Docker runtime for image: ${imageTag}`);
            const runtime = await this.startDockerRuntime(deployment.id, imageTag);
            await this.deploymentRepository.updateDeploymentRuntime(deployment.id, {
                containerId: runtime.containerId,
                internalPort: runtime.internalPort,
                externalUrl: runtime.externalUrl,
                status: 'RUNNING' as DeploymentStatus,
            });
            deploymentLogRelay.publishLog(deployment.id, 'Runtime started successfully.');
            deploymentLogRelay.publishStatus(deployment.id, 'RUNNING');

        } catch (err) {
            deploymentLogRelay.publishLog(deployment.id, err instanceof Error ? err.message : err);
            await this.deploymentRepository.updateDeploymentRuntime(deployment.id, {
                status: 'FAILED' as DeploymentStatus,
            });
            console.error(err)
            deploymentLogRelay.publishStatus(deployment.id, 'FAILED');
        }
    }

    private async prepareSourceWorkspace(deployment: DeploymentEntity, workDir: string) {
        if (deployment.sourceType === 'git') {
            if (!deployment.sourceUrl) {
                throw new AppError('Git deployments require a sourceUrl.', 400);
            }

            const cloneChildProcess = execa('git', ['clone', '--depth', '1', deployment.sourceUrl, '.'], { cwd: workDir });

            cloneChildProcess.stdout?.on('data', (data: string | Buffer) => deploymentLogRelay.publishLog(deployment.id, data));
            cloneChildProcess.stderr?.on('data', (data: string | Buffer) => deploymentLogRelay.publishLog(deployment.id, data));
            await cloneChildProcess;
            return;
        }

        if (deployment.sourceType === 'zip') {
            if (!deployment.sourceUrl) {
                throw new AppError('Zip deployments require an uploaded archive path.', 400);
            }

            const unZipChildProcess = execa('unzip', [deployment.sourceUrl, '-d', '.'], { cwd: workDir });
            unZipChildProcess.stdout?.on('data', (data: string | Buffer) => deploymentLogRelay.publishLog(deployment.id, data));
            unZipChildProcess.stderr?.on('data', (data: string | Buffer) => deploymentLogRelay.publishLog(deployment.id, data));
            await unZipChildProcess;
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
            }
        });
        let imageTag: string | null = null;

        railPackChildProcess.stdout?.on('data', (data: string | Buffer) => {
            const output = String(data);
            deploymentLogRelay.publishLog(deploymentId, output);

            const match = output.match(/Image:\s*([\w\-\.\/:@]+)/i);
            if (match) {
                imageTag = match[1]!;
            }
        });

        railPackChildProcess.stderr?.on('data', (data: string | Buffer) => deploymentLogRelay.publishLog(deploymentId, data));
        await railPackChildProcess;

        if (!imageTag) {
            throw new AppError('Railpack did not emit an image tag.', 500);
        }

        return imageTag;
    }

    private async startDockerRuntime(deploymentId: string, imageTag: string) {
        const containerName = `deployment-${deploymentId}`;
        const dockerRun = execa('docker', ['run', '-d', '-P', '--name', containerName, imageTag]);

        dockerRun.stdout?.on('data', (data: string | Buffer) => deploymentLogRelay.publishLog(deploymentId, data));
        dockerRun.stderr?.on('data', (data: string | Buffer) => deploymentLogRelay.publishLog(deploymentId, data));

        const dockerRunResult = await dockerRun;
        const containerId = dockerRunResult.stdout.trim();

        if (!containerId) {
            throw new AppError('Docker did not return a container id.', 500);
        }

        const portMappingResult = await execa('docker', ['port', containerId]);
        const portLine = portMappingResult.stdout.split(/\r?\n/).find(Boolean) ?? '';
        const portMatch = portLine.match(/^(\d+)\/tcp\s*->\s*.*:(\d+)$/);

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