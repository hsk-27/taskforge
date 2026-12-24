import { Router } from 'express';
import { env } from '../config/env.js';
import * as authController from '../controllers/auth.controller.js';
import { authenticate } from '../middleware/auth.middleware.js';
import { verifyCookieOrigin } from '../middleware/csrf.middleware.js';
import { createRateLimiter } from '../middleware/rateLimit.middleware.js';

export const authRouter = Router();

const registerLimiter = createRateLimiter({
  name: 'auth_register',
  windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
  max: env.AUTH_REGISTER_RATE_LIMIT_MAX,
});

const loginLimiter = createRateLimiter({
  name: 'auth_login',
  windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
  max: env.AUTH_LOGIN_RATE_LIMIT_MAX,
});

const refreshLimiter = createRateLimiter({
  name: 'auth_refresh',
  windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
  max: env.AUTH_REFRESH_RATE_LIMIT_MAX,
});

authRouter.post('/register', registerLimiter, authController.register);
authRouter.post('/login', loginLimiter, authController.login);
authRouter.post('/refresh', refreshLimiter, verifyCookieOrigin, authController.refresh);
authRouter.post('/logout', verifyCookieOrigin, authenticate, authController.logout);
authRouter.get('/me', authenticate, authController.me);
