import type { DeploymentLogEvent } from "../dto/depl.dto.js";

type DeploymentLogListener = (event: DeploymentLogEvent) => void;

class DeploymentLogRelay {
  private listeners = new Map<string, Set<DeploymentLogListener>>();

  subscribe(deploymentId: string, listener: DeploymentLogListener) {
    const existing = this.listeners.get(deploymentId) ?? new Set<DeploymentLogListener>();
    existing.add(listener);
    this.listeners.set(deploymentId, existing);

    return () => {
      const current = this.listeners.get(deploymentId);
      if (!current) {
        return;
      }

      current.delete(listener);
      if (current.size === 0) {
        this.listeners.delete(deploymentId);
      }
    };
  }

  publishLog(deploymentId: string, data: unknown) {
    const message = String(data ?? '').trim();
    if (!message) {
      return;
    }

    this.publish({
      type: 'log',
      deploymentId,
      message,
      timestamp: new Date().toISOString(),
    });
  }

  publishStatus(deploymentId: string, status: string) {
    this.publish({
      type: 'status',
      deploymentId,
      message: status,
      timestamp: new Date().toISOString(),
    });
  }

  private publish(event: DeploymentLogEvent) {
    const listeners = this.listeners.get(event.deploymentId);
    if (!listeners?.size) {
      return;
    }

    for (const listener of listeners) {
      listener(event);
    }
  }
}

export const deploymentLogRelay = new DeploymentLogRelay();
