import bcrypt from 'bcryptjs';
import jwt, { type JwtPayload, type Secret, type SignOptions } from 'jsonwebtoken';

import { env } from '../infra/env.js';
import { UserRepository } from '../repositories/user.repository.js';

export class AuthError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'AuthError';
    this.statusCode = statusCode;
  }
}

type PublicUser = {
  id: string;
  email: string;
  createdAt: Date;
};

export class AuthService {
  constructor(private readonly userRepository: UserRepository = new UserRepository()) {}

  private sanitizeUser(user: { id: string; email: string; createdAt: Date }): PublicUser {
    return {
      id: user.id,
      email: user.email,
      createdAt: user.createdAt,
    };
  }

  private createToken(userId: string, email: string): string {
    const secret: Secret = env.JWT_SECRET;
    const expiresIn = env.JWT_EXPIRES_IN as NonNullable<SignOptions['expiresIn']>;

    return jwt.sign({ email }, secret, {
      subject: userId,
      expiresIn,
    });
  }

  async signup(email: string, password: string) {
    const normalizedEmail = email.trim().toLowerCase();

    const existingUser = await this.userRepository.findByEmail(normalizedEmail);
    if (existingUser) {
      throw new AuthError('Email is already registered.', 409);
    }

    const passwordHash = await bcrypt.hash(password, env.BCRYPT_SALT_ROUNDS);
    const user = await this.userRepository.create(normalizedEmail, passwordHash);

    return {
      token: this.createToken(user.id, user.email),
      user: this.sanitizeUser(user),
    };
  }

  async login(email: string, password: string) {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await this.userRepository.findByEmail(normalizedEmail);

    if (!user) {
      throw new AuthError('Invalid email or password.', 401);
    }

    const passwordMatches = await bcrypt.compare(password, user.passwordHash);
    if (!passwordMatches) {
      throw new AuthError('Invalid email or password.', 401);
    }

    return {
      token: this.createToken(user.id, user.email),
      user: this.sanitizeUser(user),
    };
  }

  verifyAccessToken(token: string) {
    try {
      const payload = jwt.verify(token, env.JWT_SECRET) as JwtPayload;
      if (!payload.sub || typeof payload.sub !== 'string') {
        throw new AuthError('Invalid token payload.', 401);
      }

      return {
        userId: payload.sub,
        email: typeof payload.email === 'string' ? payload.email : undefined,
      };
    } catch {
      throw new AuthError('Invalid or expired token.', 401);
    }
  }

  async getMe(userId: string) {
    const user = await this.userRepository.findById(userId);
    if (!user) {
      throw new AuthError('User not found.', 404);
    }

    return this.sanitizeUser(user);
  }
}
