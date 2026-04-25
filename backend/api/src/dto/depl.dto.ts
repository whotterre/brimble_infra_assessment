export type ParsedDeploymentMultipartInput = {
    name?: string;
    sourceType?: string;
    sourceUrl?: string;
    sourceZipPath?: string;
    sourceZipFilename?: string;
};

export type CreateDeploymentCommand = {
    creatorId: string;
    name?: string | undefined;
    sourceType?: string | undefined; // GIT / ZIP
    sourceUrl?: string | undefined;
    sourceZipPath?: string | undefined;
};

export type DeploymentLogEvent = {
  type: 'log' | 'status';
  deploymentId: string;
  message: string;
  timestamp: string;
};