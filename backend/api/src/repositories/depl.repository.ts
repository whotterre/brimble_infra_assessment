import { prisma } from '../infra/prisma.js';
import type { DeploymentStatus } from '../generated/prisma/enums.js';

export type CreateDeploymentPersistenceInput = {
    name: string;
    sourceType: string;
    sourceUrl?: string;
    creatorId: string;
};

export type DeploymentEntity = Awaited<ReturnType<typeof prisma.deployment.create>>;

export interface DeploymentRepositoryPort {
    createDeployment(input: CreateDeploymentPersistenceInput): Promise<DeploymentEntity>;
    updateDeployment(status: DeploymentStatus, deploymentId: string): Promise<DeploymentEntity>;
    updateDeploymentImageTag(deploymentId: string, imageTag: string): Promise<DeploymentEntity>;
    updateDeploymentRuntime(
        deploymentId: string,
        input: {
            status?: DeploymentStatus;
            imageTag?: string;
            containerId?: string;
            internalPort?: number | null;
            externalUrl?: string | null;
        },
    ): Promise<DeploymentEntity>;
}

export class DeploymentRepository implements DeploymentRepositoryPort {
    async createDeployment(input: CreateDeploymentPersistenceInput): Promise<DeploymentEntity> {
        return prisma.deployment.create({
            data: {
                name: input.name,
                sourceType: input.sourceType,
                sourceUrl: input.sourceUrl ?? null,
                creatorId: input.creatorId,
            },
        });
    }

    async updateDeployment(status: DeploymentStatus, deploymentId: string): Promise<DeploymentEntity> {
        return prisma.deployment.update({
            data: {
                status,
            },
            where: {
                id: deploymentId,
            }
        });
    }

    async updateDeploymentImageTag(deploymentId: string, imageTag: string): Promise<DeploymentEntity> {
        return prisma.deployment.update({
            data: {
                imageTag,
            },
            where: {
                id: deploymentId,
            }
        });
    }

    async updateDeploymentRuntime(
        deploymentId: string,
        input: {
            status?: DeploymentStatus;
            imageTag?: string;
            containerId?: string;
            internalPort?: number | null;
            externalUrl?: string | null;
        },
    ): Promise<DeploymentEntity> {
        return prisma.deployment.update({
            data: {
                ...(input.status ? { status: input.status } : {}),
                ...(input.imageTag !== undefined ? { imageTag: input.imageTag } : {}),
                ...(input.containerId !== undefined ? { containerId: input.containerId } : {}),
                ...(input.internalPort !== undefined ? { internalPort: input.internalPort } : {}),
                ...(input.externalUrl !== undefined ? { externalUrl: input.externalUrl } : {}),
            },
            where: {
                id: deploymentId,
            },
        });
    }
}