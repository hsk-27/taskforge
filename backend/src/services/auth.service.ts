import bcrypt from 'bcryptjs';
import { User, type Role, type UserDocument } from '../models/user.model.js';
import { AppError } from '../utils/errors.js';
import { toObjectId } from '../utils/objectId.js';
import {
  hashToken,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../utils/jwt.js';

const BCRYPT_ROUNDS = 10;
const MAX_ACTIVE_REFRESH_TOKENS = 10;
// Precomputed at startup cost factor so unknown-email logins perform comparable bcrypt work.
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('taskforge-dummy-timing-equalizer', BCRYPT_ROUNDS);

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  createdAt: Date;
}

export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  user: PublicUser;
}

function toPublicUser(user: UserDocument): PublicUser {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt,
  };
}

function issueTokenPair(user: UserDocument): { accessToken: string; refreshToken: string } {
  const tokenUser = { id: user._id.toString(), email: user.email, role: user.role };
  return {
    accessToken: signAccessToken(tokenUser),
    refreshToken: signRefreshToken(tokenUser),
  };
}

export async function registerUser(input: {
  name: string;
  email: string;
  password: string;
  role: 'MEMBER' | 'WORKER';
}): Promise<AuthResponse> {
  const existing = await User.findOne({ email: input.email }).lean();
  if (existing) {
    throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'An account with this email already exists');
  }

  const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
  const user = new User({
    name: input.name,
    email: input.email,
    passwordHash,
    role: input.role,
    refreshTokenHashes: [],
  });

  const { accessToken, refreshToken } = issueTokenPair(user);
  user.refreshTokenHashes = [hashToken(refreshToken)];
  try {
    await user.save();
  } catch (err: unknown) {
    if (typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000) {
      throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'An account with this email already exists');
    }
    throw err;
  }

  return {
    accessToken,
    refreshToken,
    user: toPublicUser(user),
  };
}

export async function loginUser(input: {
  email: string;
  password: string;
}): Promise<AuthResponse> {
  const user = await User.findOne({ email: input.email }).select(
    '+passwordHash +refreshTokenHashes'
  );
  if (!user) {
    await bcrypt.compare(input.password, DUMMY_PASSWORD_HASH);
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  const passwordMatches = await bcrypt.compare(input.password, user.passwordHash);
  if (!passwordMatches) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  const { accessToken, refreshToken } = issueTokenPair(user);
  const newHash = hashToken(refreshToken);

  await User.updateOne(
    { _id: user._id },
    {
      $push: {
        refreshTokenHashes: {
          $each: [newHash],
          $slice: -MAX_ACTIVE_REFRESH_TOKENS,
        },
      },
    }
  );

  return {
    accessToken,
    refreshToken,
    user: toPublicUser(user),
  };
}

export async function refreshTokens(refreshToken: string): Promise<AuthResponse> {
  const payload = verifyRefreshToken(refreshToken);
  const oldHash = hashToken(refreshToken);

  const user = await User.findById(payload.sub).select('+refreshTokenHashes');
  if (!user || !user.refreshTokenHashes.includes(oldHash)) {
    throw new AppError(401, 'REFRESH_TOKEN_REVOKED', 'Refresh token is invalid or revoked');
  }

  const { accessToken, refreshToken: nextRefreshToken } = issueTokenPair(user);
  const nextHash = hashToken(nextRefreshToken);

  // Atomically replace the consumed refresh token hash (single-use rotation).
  const rotated = await User.findOneAndUpdate(
    { _id: user._id, refreshTokenHashes: oldHash },
    { $set: { 'refreshTokenHashes.$': nextHash } },
    { returnDocument: 'after' }
  );

  if (!rotated) {
    throw new AppError(401, 'REFRESH_TOKEN_REVOKED', 'Refresh token was already used');
  }

  return {
    accessToken,
    refreshToken: nextRefreshToken,
    user: toPublicUser(rotated),
  };
}

export async function logoutUser(userId: string, refreshToken?: string): Promise<void> {
  const userOid = toObjectId(userId, 'userId');
  if (!refreshToken) {
    await User.updateOne({ _id: userOid }, { $set: { refreshTokenHashes: [] } });
    return;
  }
  const tokenHash = hashToken(refreshToken);
  await User.updateOne({ _id: userOid }, { $pull: { refreshTokenHashes: tokenHash } });
}

export async function getCurrentUser(userId: string): Promise<PublicUser> {
  const user = await User.findById(userId);
  if (!user) {
    throw new AppError(404, 'USER_NOT_FOUND', 'User account not found');
  }
  return toPublicUser(user);
}
