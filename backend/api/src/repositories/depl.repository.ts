import { prisma } from '../infra/prisma.js';

export type CreateDeploymentPersistenceInput = {
    name: string;
    sourceType: string;
    sourceUrl?: string;
    creatorId: string;
};

export type DeploymentEntity = Awaited<ReturnType<typeof prisma.deployment.create>>;

export interface DeploymentRepositoryPort {
    createDeployment(input: CreateDeploymentPersistenceInput): Promise<DeploymentEntity>;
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
}