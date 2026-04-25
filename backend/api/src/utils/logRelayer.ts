import type { DeploymentLogEvent } from "../dto/depl.dto.js";

type DeploymentLogListener = (event: DeploymentLogEvent) => void;

class DeploymentLogRelay {
  private static readonly MAX_BUFFERED_EVENTS_PER_DEPLOYMENT = 200;

  private listeners = new Map<string, Set<DeploymentLogListener>>();
  private bufferedEvents = new Map<string, DeploymentLogEvent[]>();

  getRecentEvents(deploymentId: string): DeploymentLogEvent[] {
    return [...(this.bufferedEvents.get(deploymentId) ?? [])];
  }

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
    const existingBuffer = this.bufferedEvents.get(event.deploymentId) ?? [];
    existingBuffer.push(event);

    if (existingBuffer.length > DeploymentLogRelay.MAX_BUFFERED_EVENTS_PER_DEPLOYMENT) {
      existingBuffer.splice(
        0,
        existingBuffer.length - DeploymentLogRelay.MAX_BUFFERED_EVENTS_PER_DEPLOYMENT,
      );
    }

    this.bufferedEvents.set(event.deploymentId, existingBuffer);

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
