import { jest } from '@jest/globals';

const mockVerify = jest.fn();
const mockJoin = jest.fn();
const mockLeave = jest.fn();
const capturedInstances: any[] = [];

jest.unstable_mockModule('socket.io', () => ({
  Server: class MockServer {
    middlewareFn: any = null;
    connectionHandler: any = null;
    constructor() {
      capturedInstances.push(this);
    }
    use(fn: any) {
      this.middlewareFn = fn;
    }
    on(event: string, handler: any) {
      if (event === 'connection') {
        this.connectionHandler = handler;
      }
    }
    async connect(auth: any) {
      const socket: any = {
        id: 'sock_1',
        handshake: { auth },
        join: mockJoin,
        leave: mockLeave,
        on: jest.fn(),
        emit: jest.fn(),
      };
      let nextErr: any = null;
      const next = (err?: any) => {
        nextErr = err;
      };
      if (this.middlewareFn) {
        this.middlewareFn(socket, next);
      }
      if (!nextErr && this.connectionHandler) {
        this.connectionHandler(socket);
      }
      return { socket, nextErr };
    }
  },
}));

jest.unstable_mockModule('jsonwebtoken', () => ({
  default: { verify: mockVerify },
  verify: mockVerify,
}));

jest.unstable_mockModule('../config/env.js', () => ({
  config: { JWT_SECRET: 'test-jwt-secret-01234567890123456789012345678901' },
}));

jest.unstable_mockModule('../utils/logger.js', () => ({
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const { initializeSocket } = await import('../socketService.js');

function lastServer() {
  return capturedInstances[capturedInstances.length - 1];
}

describe('socketService: authentication and org-room isolation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockVerify.mockReset();
    mockJoin.mockReset();
    mockLeave.mockReset();
    capturedInstances.length = 0;
  });

  it('rejects sockets with a missing token', async () => {
    await initializeSocket({} as any);
    const server = lastServer();
    const result = await server.connect({});
    expect(result.nextErr).toBeDefined();
    expect(mockVerify).not.toHaveBeenCalled();
    expect(result.socket.join).not.toHaveBeenCalled();
  });

  it('rejects sockets with an invalid token', async () => {
    mockVerify.mockImplementation(() => {
      throw new Error('invalid token');
    });
    await initializeSocket({} as any);
    const server = lastServer();
    const result = await server.connect({ token: 'bad-token' });
    expect(result.nextErr).toBeDefined();
    expect(result.socket.join).not.toHaveBeenCalled();
  });

  it('authenticates a valid socket and joins only its own org room', async () => {
    mockVerify.mockReturnValue({ id: 42, organizationId: 7, role: 'EMPLOYER' });
    await initializeSocket({} as any);
    const server = lastServer();
    const result = await server.connect({ token: 'valid-token-org-7' });

    expect(result.nextErr).toBeNull();
    expect(mockVerify).toHaveBeenCalledWith(
      'valid-token-org-7',
      'test-jwt-secret-01234567890123456789012345678901'
    );
    expect(result.socket.organizationId).toBe(7);
    expect(mockJoin).toHaveBeenCalledWith('org:7');
    // A socket must not be able to join another organization's room
    expect(mockJoin).not.toHaveBeenCalledWith('org:999');
    expect(mockLeave).not.toHaveBeenCalled();
  });

  it('derives the org room server-side so a cross-tenant socket cannot join a foreign org room', async () => {
    mockVerify.mockReturnValue({ id: 43, organizationId: 11, role: 'EMPLOYEE' });
    await initializeSocket({} as any);
    const server = lastServer();
    await server.connect({ token: 'valid-token-org-11' });

    const joinedRooms = mockJoin.mock.calls.map((args) => args[0]);
    expect(joinedRooms).toContain('org:11');
    expect(joinedRooms).not.toContain('org:12');
    expect(joinedRooms).not.toContain('org:999');
  });
});
