import { Server as SocketIOServer, Socket } from 'socket.io';
import { Server as HttpServer } from 'http';
import jwt from 'jsonwebtoken';
import { config } from '../config/env.js';
import { JWTPayload } from '../types/auth.js';
import logger from '../utils/logger.js';

let io: SocketIOServer | null = null;

export interface AuthenticatedSocketData {
  user: JWTPayload;
  organizationId: number;
}

export interface SocketAckResponse {
  ok: boolean;
  room?: string;
  error?: string;
}

export interface InitializeSocketOptions {
  /** Optional custom JWT verifier (defaults to jsonwebtoken.verify with config.JWT_SECRET). */
  verifyToken?: (token: string) => JWTPayload;
}

/**
 * Server-derived canonical room helpers scoped strictly to an organization.
 */
export const orgRoom = (organizationId: number): string => `org:${organizationId}`;
export const orgTransactionRoom = (organizationId: number, transactionId: string): string =>
  `org:${organizationId}:transaction:${transactionId}`;
export const orgBulkRoom = (organizationId: number, batchId: string): string =>
  `org:${organizationId}:bulk:${batchId}`;
export const orgBalanceRoom = (organizationId: number, walletAddress: string): string =>
  `org:${organizationId}:balance:${walletAddress}`;

const SAFE_RESOURCE_ID = /^[A-Za-z0-9._-]+$/;

function isValidResourceId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 && SAFE_RESOURCE_ID.test(value);
}

function isValidOrganizationId(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

/**
 * Extract bearer token from Socket.IO handshake (`auth.token` or `Authorization` header).
 */
export function extractSocketToken(socket: Socket): string | null {
  const authToken = socket.handshake.auth?.token;
  if (typeof authToken === 'string' && authToken.trim().length > 0) {
    const trimmed = authToken.trim();
    return trimmed.toLowerCase().startsWith('bearer ') ? trimmed.slice(7).trim() || null : trimmed;
  }

  const authHeader = socket.handshake.headers?.authorization;
  if (typeof authHeader === 'string' && authHeader.trim().length > 0) {
    const [scheme, token] = authHeader.trim().split(/\s+/);
    if (scheme?.toLowerCase() === 'bearer' && token) {
      return token.trim() || null;
    }
  }

  return null;
}

function defaultVerifyToken(token: string): JWTPayload {
  return jwt.verify(token, config.JWT_SECRET) as JWTPayload;
}

function replyError(
  socket: Socket,
  code: string,
  message: string,
  ack?: (resp: SocketAckResponse) => void
): void {
  if (typeof ack === 'function') {
    ack({ ok: false, error: `${code}: ${message}` });
  }
  socket.emit('error:forbidden', { code, message });
}

function replySuccess(room: string, ack?: (resp: SocketAckResponse) => void): void {
  if (typeof ack === 'function') {
    ack({ ok: true, room });
  }
}

export const initializeSocket = (httpServer: HttpServer, options: InitializeSocketOptions = {}) => {
  const verifyToken = options.verifyToken ?? defaultVerifyToken;

  io = new SocketIOServer(httpServer, {
    cors: {
      origin: config.CORS_ORIGIN,
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  // Authenticate every socket during handshake and bind organizationId server-side.
  io.use((socket, next) => {
    const token = extractSocketToken(socket);
    if (!token) {
      logger.warn('Rejected unauthenticated socket connection: missing token', {
        socketId: socket.id,
      });
      return next(new Error('UNAUTHORIZED: Authentication token required'));
    }

    try {
      const decoded = verifyToken(token);
      if (!decoded || typeof decoded.id !== 'number') {
        return next(new Error('UNAUTHORIZED: Invalid token payload'));
      }
      if (!isValidOrganizationId(decoded.organizationId)) {
        logger.warn('Rejected socket connection: missing valid organizationId', {
          socketId: socket.id,
          userId: decoded.id,
        });
        return next(new Error('FORBIDDEN: Valid organization membership required'));
      }

      socket.data.user = decoded;
      socket.data.organizationId = decoded.organizationId;
      return next();
    } catch {
      logger.warn('Rejected socket connection: invalid or expired JWT', {
        socketId: socket.id,
      });
      return next(new Error('UNAUTHORIZED: Invalid or expired token'));
    }
  });

  io.on('connection', (socket: Socket) => {
    const user = socket.data.user as JWTPayload;
    const organizationId = socket.data.organizationId as number;

    // Server-side room assignment: always join the authenticated user's own org room.
    const ownOrgRoom = orgRoom(organizationId);
    void socket.join(ownOrgRoom);

    logger.info('Authenticated socket client connected', {
      socketId: socket.id,
      userId: user.id,
      organizationId,
      room: ownOrgRoom,
    });

    socket.on('disconnect', () => {
      logger.info('Socket client disconnected', {
        socketId: socket.id,
        userId: user.id,
        organizationId,
      });
    });

    // Block arbitrary room joins from clients.
    const rejectArbitraryJoin = (
      attempted: unknown,
      ack?: (resp: SocketAckResponse) => void
    ) => {
      logger.warn('Blocked arbitrary room join attempt', {
        socketId: socket.id,
        userId: user.id,
        organizationId,
        attempted,
      });
      replyError(socket, 'FORBIDDEN', 'Clients cannot join arbitrary rooms', ack);
    };

    socket.on('join', rejectArbitraryJoin);
    socket.on('join:room', rejectArbitraryJoin);
    socket.on('subscribe:org', (payload: unknown, ack?: (resp: SocketAckResponse) => void) => {
      const requestedOrgId =
        typeof payload === 'number'
          ? payload
          : typeof payload === 'object' && payload !== null && 'organizationId' in payload
            ? (payload as { organizationId?: unknown }).organizationId
            : undefined;

      if (requestedOrgId !== undefined && requestedOrgId !== organizationId) {
        logger.warn('Blocked cross-tenant org room subscription attempt', {
          socketId: socket.id,
          userId: user.id,
          organizationId,
          requestedOrgId,
        });
        return replyError(socket, 'FORBIDDEN', 'Cannot subscribe to another organization room', ack);
      }

      void socket.join(ownOrgRoom);
      return replySuccess(ownOrgRoom, ack);
    });

    // Handle subscription to specific transaction updates (strictly org-scoped)
    socket.on(
      'subscribe:transaction',
      (
        payload: string | { transactionId?: string; organizationId?: number },
        ack?: (resp: SocketAckResponse) => void
      ) => {
        const transactionId = typeof payload === 'string' ? payload : payload?.transactionId;
        const requestedOrgId = typeof payload === 'object' && payload !== null ? payload.organizationId : undefined;

        if (requestedOrgId !== undefined && requestedOrgId !== organizationId) {
          logger.warn('Blocked cross-tenant transaction subscription attempt', {
            socketId: socket.id,
            userId: user.id,
            organizationId,
            requestedOrgId,
          });
          return replyError(socket, 'FORBIDDEN', 'Cross-tenant subscription denied', ack);
        }

        if (!isValidResourceId(transactionId)) {
          return replyError(socket, 'BAD_REQUEST', 'Invalid transactionId', ack);
        }

        const room = orgTransactionRoom(organizationId, transactionId);
        void socket.join(room);
        logger.info('Socket client subscribed to org-scoped transaction', {
          socketId: socket.id,
          organizationId,
          transactionId,
          room,
        });
        return replySuccess(room, ack);
      }
    );

    socket.on(
      'unsubscribe:transaction',
      (payload: string | { transactionId?: string }) => {
        const transactionId = typeof payload === 'string' ? payload : payload?.transactionId;
        if (!isValidResourceId(transactionId)) return;
        const room = orgTransactionRoom(organizationId, transactionId);
        void socket.leave(room);
      }
    );

    // Handle subscription to bulk payroll batch updates (strictly org-scoped)
    socket.on(
      'subscribe:bulk',
      (
        payload: { batchId?: string; organizationId?: number },
        ack?: (resp: SocketAckResponse) => void
      ) => {
        const batchId = payload?.batchId;
        const requestedOrgId = payload?.organizationId;

        if (requestedOrgId !== undefined && requestedOrgId !== organizationId) {
          logger.warn('Blocked cross-tenant bulk batch subscription attempt', {
            socketId: socket.id,
            userId: user.id,
            organizationId,
            requestedOrgId,
            batchId,
          });
          return replyError(socket, 'FORBIDDEN', 'Cross-tenant subscription denied', ack);
        }

        if (!isValidResourceId(batchId)) {
          return replyError(socket, 'BAD_REQUEST', 'Invalid batchId', ack);
        }

        const room = orgBulkRoom(organizationId, batchId);
        void socket.join(room);
        logger.info('Socket client subscribed to org-scoped bulk batch', {
          socketId: socket.id,
          organizationId,
          batchId,
          room,
        });
        return replySuccess(room, ack);
      }
    );

    socket.on('unsubscribe:bulk', (payload: { batchId?: string }) => {
      const batchId = payload?.batchId;
      if (!isValidResourceId(batchId)) return;
      const room = orgBulkRoom(organizationId, batchId);
      void socket.leave(room);
    });

    // Handle subscription to wallet balance updates (strictly org-scoped + wallet-checked for non-admins)
    socket.on(
      'subscribe:balance',
      (
        payload: string | { walletAddress?: string; organizationId?: number },
        ack?: (resp: SocketAckResponse) => void
      ) => {
        const walletAddress = typeof payload === 'string' ? payload : payload?.walletAddress;
        const requestedOrgId = typeof payload === 'object' && payload !== null ? payload.organizationId : undefined;

        if (requestedOrgId !== undefined && requestedOrgId !== organizationId) {
          logger.warn('Blocked cross-tenant balance subscription attempt', {
            socketId: socket.id,
            userId: user.id,
            organizationId,
            requestedOrgId,
          });
          return replyError(socket, 'FORBIDDEN', 'Cross-tenant subscription denied', ack);
        }

        if (!isValidResourceId(walletAddress)) {
          return replyError(socket, 'BAD_REQUEST', 'Invalid walletAddress', ack);
        }

        const privilegedRole = user.role === 'EMPLOYER' || user.role === 'ADMIN';
        if (!privilegedRole && user.walletAddress && user.walletAddress !== walletAddress) {
          logger.warn('Blocked unauthorized wallet balance subscription', {
            socketId: socket.id,
            userId: user.id,
            organizationId,
          });
          return replyError(socket, 'FORBIDDEN', 'Cannot subscribe to another user wallet balance', ack);
        }

        const room = orgBalanceRoom(organizationId, walletAddress);
        void socket.join(room);
        logger.info('Socket client subscribed to org-scoped balance updates', {
          socketId: socket.id,
          organizationId,
          walletAddress,
          room,
        });
        return replySuccess(room, ack);
      }
    );

    socket.on('unsubscribe:balance', (payload: string | { walletAddress?: string }) => {
      const walletAddress = typeof payload === 'string' ? payload : payload?.walletAddress;
      if (!isValidResourceId(walletAddress)) return;
      const room = orgBalanceRoom(organizationId, walletAddress);
      void socket.leave(room);
    });
  });

  return io;
};

/**
 * Emit an event to all authenticated sockets belonging to a single organization.
 */
export const emitOrgEvent = (organizationId: number, event: string, data?: Record<string, unknown>) => {
  try {
    const ioInstance = getIO();
    ioInstance.to(orgRoom(organizationId)).emit(event, {
      organizationId,
      timestamp: new Date().toISOString(),
      ...data,
    });
  } catch (error) {
    logger.warn('Failed to emit org event', { organizationId, event, error });
  }
};

// Helper to emit bulk payroll updates strictly within the owning organization's room.
export const emitBulkUpdate = (
  batchId: string,
  status: string,
  data?: Record<string, any>,
  organizationId?: number
) => {
  try {
    const ioInstance = getIO();
    const resolvedOrgId = organizationId ?? data?.organizationId;
    if (!isValidOrganizationId(resolvedOrgId)) {
      logger.warn('Skipping bulk update broadcast without valid organizationId', { batchId, status });
      return;
    }

    ioInstance.to(orgBulkRoom(resolvedOrgId, batchId)).emit('bulk:confirmation', {
      batchId,
      status,
      organizationId: resolvedOrgId,
      timestamp: new Date().toISOString(),
      ...data,
    });
  } catch (error) {
    logger.warn('Failed to emit bulk update', { batchId, error });
  }
};

export const getIO = (): SocketIOServer => {
  if (!io) {
    throw new Error('Socket.IO not initialized');
  }
  return io;
};

// Helper to emit balance updates strictly within the owning organization's room.
export const emitBalanceUpdate = (
  walletAddress: string,
  data?: Record<string, any>,
  organizationId?: number
) => {
  try {
    const ioInstance = getIO();
    const resolvedOrgId = organizationId ?? data?.organizationId;
    if (!isValidOrganizationId(resolvedOrgId)) {
      logger.warn('Skipping balance update broadcast without valid organizationId', {
        walletAddress,
      });
      return;
    }

    ioInstance.to(orgBalanceRoom(resolvedOrgId, walletAddress)).emit('balance:update', {
      walletAddress,
      organizationId: resolvedOrgId,
      timestamp: new Date().toISOString(),
      ...data,
    });
  } catch (error) {
    logger.warn('Failed to emit balance update', { walletAddress, error });
  }
};

// Helper to emit transaction updates strictly within the owning organization's room.
export const emitTransactionUpdate = (
  transactionId: string,
  status: string,
  data?: Record<string, any>,
  organizationId?: number
) => {
  try {
    const ioInstance = getIO();
    const resolvedOrgId = organizationId ?? data?.organizationId;
    if (!isValidOrganizationId(resolvedOrgId)) {
      logger.warn('Skipping transaction update broadcast without valid organizationId', {
        transactionId,
        status,
      });
      return;
    }

    ioInstance.to(orgTransactionRoom(resolvedOrgId, transactionId)).emit('transaction:update', {
      transactionId,
      status,
      organizationId: resolvedOrgId,
      timestamp: new Date().toISOString(),
      ...data,
    });
  } catch (error) {
    logger.warn('Failed to emit transaction update', { transactionId, error });
  }
};
