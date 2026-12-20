import http from 'http';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { io as createClient, Socket as ClientSocket } from 'socket.io-client';
import type { Server as SocketIOServer } from 'socket.io';
import {
  initializeSocket,
  emitBulkUpdate,
  emitBalanceUpdate,
  emitTransactionUpdate,
  emitOrgEvent,
  orgRoom,
  orgBulkRoom,
  type SocketAckResponse,
} from '../socketService.js';

const TEST_JWT_SECRET = crypto.randomBytes(48).toString('hex');

jest.mock('../../config/env.js', () => ({
  config: {
    CORS_ORIGIN: '*',
    JWT_SECRET: 'placeholder-overridden-by-verifyToken',
  },
}));

jest.mock('../../utils/logger.js', () => ({
  __esModule: true,
  default: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

function signToken(payload: Record<string, unknown>, secret = TEST_JWT_SECRET, expiresIn = '1h') {
  return jwt.sign(payload, secret, { expiresIn });
}

function connectClient(
  url: string,
  options: { token?: string; headerToken?: string } = {}
): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const client = createClient(url, {
      transports: ['websocket'],
      reconnection: false,
      auth: options.token ? { token: options.token } : undefined,
      extraHeaders: options.headerToken
        ? { Authorization: `Bearer ${options.headerToken}` }
        : undefined,
    });

    client.once('connect', () => resolve(client));
    client.once('connect_error', (err) => {
      client.close();
      reject(err);
    });
  });
}

function emitWithAck<T = SocketAckResponse>(
  client: ClientSocket,
  event: string,
  payload: unknown
): Promise<T> {
  return new Promise((resolve) => {
    client.emit(event, payload, (response: T) => resolve(response));
  });
}

describe('socketService authentication & org-room isolation (#1997)', () => {
  let httpServer: http.Server;
  let ioServer: SocketIOServer;
  let serverUrl: string;
  const openClients: ClientSocket[] = [];

  beforeEach(async () => {
    httpServer = http.createServer();
    ioServer = initializeSocket(httpServer, {
      verifyToken: (token) => jwt.verify(token, TEST_JWT_SECRET) as any,
    });

    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = httpServer.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind test HTTP server');
    }
    serverUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    while (openClients.length > 0) {
      const c = openClients.pop();
      c?.disconnect();
      c?.close();
    }
    await new Promise<void>((resolve) => ioServer.close(() => resolve()));
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  });

  it('rejects unauthenticated sockets without a JWT', async () => {
    await expect(connectClient(serverUrl)).rejects.toThrow(/UNAUTHORIZED/i);
  });

  it('rejects sockets presenting an invalid or wrong-secret JWT', async () => {
    const badToken = signToken({ id: 1, organizationId: 10, role: 'EMPLOYER' }, 'wrong-secret');
    await expect(connectClient(serverUrl, { token: badToken })).rejects.toThrow(/UNAUTHORIZED/i);
  });

  it('rejects sockets whose JWT lacks a valid organizationId', async () => {
    const noOrgToken = signToken({ id: 2, role: 'EMPLOYER' });
    await expect(connectClient(serverUrl, { token: noOrgToken })).rejects.toThrow(/FORBIDDEN/i);
  });

  it('authenticates via auth.token and Authorization header and auto-joins only own org room', async () => {
    const tokenA = signToken({ id: 10, organizationId: 101, role: 'EMPLOYER' });
    const tokenB = signToken({ id: 20, organizationId: 202, role: 'EMPLOYER' });

    const clientA = await connectClient(serverUrl, { token: tokenA });
    const clientB = await connectClient(serverUrl, { headerToken: tokenB });
    openClients.push(clientA, clientB);

    const serverSocketA = ioServer.sockets.sockets.get(clientA.id!);
    const serverSocketB = ioServer.sockets.sockets.get(clientB.id!);

    expect(serverSocketA?.rooms.has(orgRoom(101))).toBe(true);
    expect(serverSocketA?.rooms.has(orgRoom(202))).toBe(false);
    expect(serverSocketB?.rooms.has(orgRoom(202))).toBe(true);
    expect(serverSocketB?.rooms.has(orgRoom(101))).toBe(false);
  });

  it('prevents clients from joining arbitrary rooms or subscribing to another organization', async () => {
    const tokenOrg2 = signToken({ id: 21, organizationId: 2, role: 'EMPLOYER' });
    const clientOrg2 = await connectClient(serverUrl, { token: tokenOrg2 });
    openClients.push(clientOrg2);

    const joinRes = await emitWithAck(clientOrg2, 'join', 'org:1');
    expect(joinRes.ok).toBe(false);
    expect(joinRes.error).toMatch(/FORBIDDEN/i);

    const joinRoomRes = await emitWithAck(clientOrg2, 'join:room', 'org:1:bulk:batch-42');
    expect(joinRoomRes.ok).toBe(false);
    expect(joinRoomRes.error).toMatch(/FORBIDDEN/i);

    const subOrgRes = await emitWithAck(clientOrg2, 'subscribe:org', { organizationId: 1 });
    expect(subOrgRes.ok).toBe(false);
    expect(subOrgRes.error).toMatch(/FORBIDDEN/i);

    const spoofBulkRes = await emitWithAck(clientOrg2, 'subscribe:bulk', {
      batchId: 'batch-42',
      organizationId: 1,
    });
    expect(spoofBulkRes.ok).toBe(false);
    expect(spoofBulkRes.error).toMatch(/FORBIDDEN/i);

    const injectionRes = await emitWithAck(clientOrg2, 'subscribe:bulk', {
      batchId: 'org:1:bulk:batch-42',
    });
    expect(injectionRes.ok).toBe(false);
    expect(injectionRes.error).toMatch(/BAD_REQUEST/i);

    const serverSocket = ioServer.sockets.sockets.get(clientOrg2.id!);
    expect(serverSocket?.rooms.has(orgRoom(1))).toBe(false);
    expect(serverSocket?.rooms.has(orgBulkRoom(1, 'batch-42'))).toBe(false);
  });

  it('isolates bulk, transaction, balance, and org broadcasts strictly per organization', async () => {
    const tokenOrg1 = signToken({ id: 1, organizationId: 1, role: 'EMPLOYER' });
    const tokenOrg2 = signToken({ id: 2, organizationId: 2, role: 'EMPLOYER' });

    const clientOrg1 = await connectClient(serverUrl, { token: tokenOrg1 });
    const clientOrg2 = await connectClient(serverUrl, { token: tokenOrg2 });
    openClients.push(clientOrg1, clientOrg2);

    // Both orgs subscribe to the exact same batchId & transactionId — rooms must remain isolated
    const sub1 = await emitWithAck(clientOrg1, 'subscribe:bulk', { batchId: 'shared-batch-id' });
    const sub2 = await emitWithAck(clientOrg2, 'subscribe:bulk', { batchId: 'shared-batch-id' });
    expect(sub1).toEqual({ ok: true, room: 'org:1:bulk:shared-batch-id' });
    expect(sub2).toEqual({ ok: true, room: 'org:2:bulk:shared-batch-id' });

    await emitWithAck(clientOrg1, 'subscribe:transaction', 'tx-shared-123');
    await emitWithAck(clientOrg2, 'subscribe:transaction', 'tx-shared-123');

    await emitWithAck(clientOrg1, 'subscribe:balance', 'GWALLET111');
    await emitWithAck(clientOrg2, 'subscribe:balance', 'GWALLET111');

    const org1Bulk: unknown[] = [];
    const org2Bulk: unknown[] = [];
    const org1Tx: unknown[] = [];
    const org2Tx: unknown[] = [];
    const org1Bal: unknown[] = [];
    const org2Bal: unknown[] = [];
    const org1Alerts: unknown[] = [];
    const org2Alerts: unknown[] = [];

    clientOrg1.on('bulk:confirmation', (msg) => org1Bulk.push(msg));
    clientOrg2.on('bulk:confirmation', (msg) => org2Bulk.push(msg));
    clientOrg1.on('transaction:update', (msg) => org1Tx.push(msg));
    clientOrg2.on('transaction:update', (msg) => org2Tx.push(msg));
    clientOrg1.on('balance:update', (msg) => org1Bal.push(msg));
    clientOrg2.on('balance:update', (msg) => org2Bal.push(msg));
    clientOrg1.on('payroll:notice', (msg) => org1Alerts.push(msg));
    clientOrg2.on('payroll:notice', (msg) => org2Alerts.push(msg));

    // Emit exclusively to Organization 1
    emitBulkUpdate('shared-batch-id', 'completed', { progress: 100 }, 1);
    emitTransactionUpdate('tx-shared-123', 'confirmed', { ledger: 500 }, 1);
    emitBalanceUpdate('GWALLET111', { balance: '420.00' }, 1);
    emitOrgEvent(1, 'payroll:notice', { secret: 'org-1-only' });

    await new Promise((r) => setTimeout(r, 80));

    expect(org1Bulk).toHaveLength(1);
    expect(org2Bulk).toHaveLength(0);
    expect(org1Tx).toHaveLength(1);
    expect(org2Tx).toHaveLength(0);
    expect(org1Bal).toHaveLength(1);
    expect(org2Bal).toHaveLength(0);
    expect(org1Alerts).toHaveLength(1);
    expect(org2Alerts).toHaveLength(0);
  });

  it('blocks employees from subscribing to another wallet address balance within their org', async () => {
    const empToken = signToken({
      id: 99,
      organizationId: 5,
      role: 'EMPLOYEE',
      walletAddress: 'GOWNWALLET999',
    });
    const empClient = await connectClient(serverUrl, { token: empToken });
    openClients.push(empClient);

    const otherRes = await emitWithAck(empClient, 'subscribe:balance', 'GOTHERWALLET888');
    expect(otherRes.ok).toBe(false);
    expect(otherRes.error).toMatch(/FORBIDDEN/i);

    const ownRes = await emitWithAck(empClient, 'subscribe:balance', 'GOWNWALLET999');
    expect(ownRes).toEqual({ ok: true, room: 'org:5:balance:GOWNWALLET999' });
  });
});
