import type { FastifyReply, FastifyRequest } from 'fastify';

import { AuthError, AuthService } from '../services/auth.service.js';

const authService = new AuthService();

type AuthBody = {
  email?: string;
  password?: string;
};

const isEmailValid = (email: string): boolean => {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
};

const validateAuthBody = (body: AuthBody) => {
  const email = body.email?.trim();
  const password = body.password?.trim();

  if (!email || !password) {
    throw new AuthError('Email and password are required.', 400);
  }

  if (!isEmailValid(email)) {
    throw new AuthError('Email format is invalid.', 400);
  }

  if (password.length < 8) {
    throw new AuthError('Password must be at least 8 characters long.', 400);
  }

  return { email, password };
};

export const signupHandler = async (
  request: FastifyRequest<{ Body: AuthBody }>,
  reply: FastifyReply,
) => {
  try {
    const { email, password } = validateAuthBody(request.body ?? {});
    const result = await authService.signup(email, password);

    return reply.status(201).send(result);
  } catch (error) {
    if (error instanceof AuthError) {
      return reply.status(error.statusCode).send({ message: error.message });
    }

    request.log.error(error);
    return reply.status(500).send({ message: 'Internal server error.' });
  }
};

export const loginHandler = async (
  request: FastifyRequest<{ Body: AuthBody }>,
  reply: FastifyReply,
) => {
  try {
    const { email, password } = validateAuthBody(request.body ?? {});
    const result = await authService.login(email, password);

    return reply.status(200).send(result);
  } catch (error) {
    if (error instanceof AuthError) {
      return reply.status(error.statusCode).send({ message: error.message });
    }

    request.log.error(error);
    return reply.status(500).send({ message: 'Internal server error.' });
  }
};

export const meHandler = async (request: FastifyRequest, reply: FastifyReply) => {
  try {
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AuthError('Missing bearer token.', 401);
    }

    const token = authHeader.replace('Bearer ', '').trim();
    if (!token) {
      throw new AuthError('Missing bearer token.', 401);
    }

    const { userId } = authService.verifyAccessToken(token);
    const user = await authService.getMe(userId);

    return reply.status(200).send({ user });
  } catch (error) {
    if (error instanceof AuthError) {
      return reply.status(error.statusCode).send({ message: error.message });
    }

    request.log.error(error);
    return reply.status(500).send({ message: 'Internal server error.' });
  }
};
