import { Injectable, Logger } from '@nestjs/common';
import type { Socket } from 'socket.io';
import type { SocketSessionEvictor } from './auth-revocation.service';

export interface ActiveSocketRecord {
  socket: Socket;
  userId: string;
  sessionKey: string;
}

const MAX_SOCKETS_PER_USER = 5;

/**
 * Single-instance in-memory WebSocket connection registry.
 * Maps socketId -> { userId, sessionKey } and userId -> socketIds so local
 * logout and global revocation can immediately evict matching sockets.
 */
@Injectable()
export class SessionRegistryService implements SocketSessionEvictor {
  private readonly logger = new Logger(SessionRegistryService.name);
  private readonly socketsById = new Map<string, ActiveSocketRecord>();
  private readonly socketsByUser = new Map<string, Set<string>>();

  registerSocket(
    socket: Socket,
    userId: string,
    sessionKey: string,
  ): { allowed: boolean; reason?: string } {
    const existingSet = this.socketsByUser.get(userId) ?? new Set<string>();
    if (existingSet.size >= MAX_SOCKETS_PER_USER) {
      return {
        allowed: false,
        reason: 'Maximum concurrent WebSocket connections exceeded.',
      };
    }

    existingSet.add(socket.id);
    this.socketsByUser.set(userId, existingSet);
    this.socketsById.set(socket.id, { socket, userId, sessionKey });
    return { allowed: true };
  }

  unregisterSocket(socketId: string): void {
    const record = this.socketsById.get(socketId);
    if (!record) {
      return;
    }
    this.socketsById.delete(socketId);
    const userSet = this.socketsByUser.get(record.userId);
    if (userSet) {
      userSet.delete(socketId);
      if (userSet.size === 0) {
        this.socketsByUser.delete(record.userId);
      }
    }
  }

  getActiveSocketCount(userId: string): number {
    return this.socketsByUser.get(userId)?.size ?? 0;
  }

  async disconnectSessionSockets(
    userId: string,
    sessionKey: string,
  ): Promise<void> {
    const userSet = this.socketsByUser.get(userId);
    if (!userSet) {
      return;
    }

    for (const socketId of [...userSet]) {
      const record = this.socketsById.get(socketId);
      if (record && record.sessionKey === sessionKey) {
        this.evictSocket(record, 'SESSION_LOGOUT');
      }
    }
  }

  async disconnectAllUserSockets(userId: string): Promise<void> {
    const userSet = this.socketsByUser.get(userId);
    if (!userSet) {
      return;
    }

    for (const socketId of [...userSet]) {
      const record = this.socketsById.get(socketId);
      if (record) {
        this.evictSocket(record, 'ACCOUNT_REVOKED');
      }
    }
  }

  private evictSocket(record: ActiveSocketRecord, reason: string): void {
    try {
      record.socket.emit('system:force_disconnect', {
        event: 'system:force_disconnect',
        data: { reason },
        meta: { timestamp: new Date().toISOString() },
      });
      record.socket.disconnect(true);
    } catch (error) {
      this.logger.warn(
        `Socket eviction failed for ${record.socket.id}: ${
          error instanceof Error ? error.message : 'unknown'
        }`,
      );
    } finally {
      this.unregisterSocket(record.socket.id);
    }
  }
}
