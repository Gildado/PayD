import { config } from '../config/env.js';
import {
  signAccessToken,
  signRefreshToken,
  verifyRefreshTokenWithKeyring,
} from '../utils/jwtSecurity.js';

export const generateToken = (user: any) => {
  return signAccessToken(
    {
      id: user.id,
      walletAddress: user.wallet_address ?? user.walletAddress ?? null,
      email: user.email ?? null,
      organizationId: user.organization_id ?? user.organizationId ?? null,
      role: user.role,
    },
    config,
    { expiresIn: '1h' }
  );
};

export const generateRefreshToken = (userId: number): string => {
  return signRefreshToken({ id: userId }, config, { expiresIn: '7d' });
};

export const verifyRefreshToken = (token: string): { id: number } => {
  return verifyRefreshTokenWithKeyring<{ id: number }>(token, config);
};
