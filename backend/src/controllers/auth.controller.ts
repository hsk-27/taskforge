import type { Request, Response } from 'express';
import { getAuthUser } from '../middleware/auth.middleware.js';
import { parseInput } from '../utils/validate.js';
import * as authService from '../services/auth.service.js';
import {
  loginSchema,
  logoutSchema,
  refreshSchema,
  registerSchema,
} from '../validators/schemas.js';

export async function register(req: Request, res: Response): Promise<void> {
  const input = parseInput(registerSchema, req.body);
  const result = await authService.registerUser(input);
  res.status(201).json(result);
}

export async function login(req: Request, res: Response): Promise<void> {
  const input = parseInput(loginSchema, req.body);
  const result = await authService.loginUser(input);
  res.status(200).json(result);
}

export async function refresh(req: Request, res: Response): Promise<void> {
  const input = parseInput(refreshSchema, req.body);
  const result = await authService.refreshTokens(input.refreshToken);
  res.status(200).json(result);
}

export async function logout(req: Request, res: Response): Promise<void> {
  const user = getAuthUser(req);
  const input = parseInput(logoutSchema, req.body ?? {});
  await authService.logoutUser(user.id, input.refreshToken);
  res.status(204).send();
}

export async function me(req: Request, res: Response): Promise<void> {
  const user = getAuthUser(req);
  const profile = await authService.getCurrentUser(user.id);
  res.status(200).json({ user: profile });
}
