import { Server as SocketIOServer, Socket } from 'socket.io';
import { Server as HttpServer } from 'http';
import { config } from '../config/env.js';
import logger from '../utils/logger.js';
import jwt from 'jsonwebtoken';
import { JWTPayload } from '../types/auth.js';

let io: SocketIOServer | null = null;

interface AuthenticatedSocket extends Socket {
  user?: JWTPayload;
  organizationId?: number;
}

function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;

  const [scheme, token] = authHeader.split(' ');
  if (!scheme || scheme.toLowerCase() !== 'bearer' || !token) {
    return null;
  }

  return token.trim() || null;
}

function verifySocketToken(token: string): JWTPayload | null {
  try {
    return jwt.verify(token, config.JWT_SECRET) as JWTPayload;
  } catch (error) {
    logger.warn('Socket JWT verification failed', { error });
    return null;
  }
}

export const initializeSocket = (httpServer: HttpServer) => {
  io = new SocketIOServer(httpServer, {
    cors: {
      origin: config.CORS_ORIGIN,
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  io.use((socket: AuthenticatedSocket, next) => {
    const token = extractBearerToken(socket.handshake.auth.token);

    if (!token) {
      logger.warn('Socket connection rejected: missing token', { socketId: socket.id });
      return next(new Error('Authentication token required'));
    }

    const decoded = verifySocketToken(token);
    if (!decoded) {
      logger.warn('Socket connection rejected: invalid token', { socketId: socket.id });
      return next(new Error('Invalid or expired authentication token'));
    }

    socket.user = decoded;
    socket.organizationId = decoded.organizationId ?? undefined;

    logger.info('Socket client authenticated', {
      socketId: socket.id,
      userId: decoded.id,
      organizationId: decoded.organizationId,
    });

    next();
  });

  io.on('connection', (socket: AuthenticatedSocket) => {
    const orgId = socket.organizationId;
    logger.info('Socket client connected', { socketId: socket.id, organizationId: orgId });

    // Auto-join organization room for org-specific broadcasts
    if (orgId) {
      socket.join(`org:${orgId}`);
      logger.info('Socket client joined org room', { socketId: socket.id, organizationId: orgId });
    }

    socket.on('disconnect', () => {
      logger.info('Socket client disconnected', { socketId: socket.id, organizationId: orgId });
    });

    // Handle subscription to specific transaction updates
    socket.on('subscribe:transaction', (transactionId: string) => {
      logger.info('Socket client subscribed to transaction', { socketId: socket.id, transactionId, organizationId: orgId });
      socket.join(`transaction:${transactionId}`);
    });

    socket.on('unsubscribe:transaction', (transactionId: string) => {
      logger.info('Socket client unsubscribed from transaction', { socketId: socket.id, transactionId, organizationId: orgId });
      socket.leave(`transaction:${transactionId}`);
    });

    // Handle subscription to bulk payroll batch updates
    socket.on('subscribe:bulk', ({ batchId }: { batchId: string }) => {
      logger.info('Socket client subscribed to bulk batch', { socketId: socket.id, batchId, organizationId: orgId });
      socket.join(`bulk:${batchId}`);
    });

    socket.on('unsubscribe:bulk', ({ batchId }: { batchId: string }) => {
      logger.info('Socket client unsubscribed from bulk batch', { socketId: socket.id, batchId, organizationId: orgId });
      socket.leave(`bulk:${batchId}`);
    });

    // Handle subscription to wallet balance updates
    socket.on('subscribe:balance', (walletAddress: string) => {
      logger.info('Socket client subscribed to balance updates', { socketId: socket.id, walletAddress, organizationId: orgId });
      socket.join(`balance:${walletAddress}`);
    });

    socket.on('unsubscribe:balance', (walletAddress: string) => {
      logger.info('Socket client unsubscribed from balance updates', { socketId: socket.id, walletAddress, organizationId: orgId });
      socket.leave(`balance:${walletAddress}`);
    });
  });

  return io;
};

// Helper to emit bulk payroll updates
export const emitBulkUpdate = (batchId: string, status: string, data?: any) => {
  try {
    const ioInstance = getIO();
    ioInstance.to(`bulk:${batchId}`).emit('bulk:confirmation', {
      batchId,
      status,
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

// Helper to emit balance updates to subscribers of a specific wallet address
export const emitBalanceUpdate = (walletAddress: string, data?: any) => {
  try {
    const ioInstance = getIO();
    ioInstance.to(`balance:${walletAddress}`).emit('balance:update', {
      walletAddress,
      timestamp: new Date().toISOString(),
      ...data,
    });
  } catch (error) {
    logger.warn('Failed to emit balance update', { walletAddress, error });
  }
};

// Helper to emit transaction updates
export const emitTransactionUpdate = (transactionId: string, status: string, data?: any) => {
  try {
    const ioInstance = getIO();
    ioInstance.to(`transaction:${transactionId}`).emit('transaction:update', {
      transactionId,
      status,
      timestamp: new Date().toISOString(),
      ...data,
    });
  } catch (error) {
    logger.warn('Failed to emit transaction update', { transactionId, error });
  }
};
