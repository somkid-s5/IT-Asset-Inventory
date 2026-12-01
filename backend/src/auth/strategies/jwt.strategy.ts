import { ExtractJwt, Strategy } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';

function extractJwtFromCookie(req: unknown) {
  if (req && typeof req === 'object' && 'cookies' in req) {
    const cookies = (req as { cookies?: Record<string, unknown> }).cookies;
    if (cookies && typeof cookies === 'object' && 'access_token' in cookies) {
      return String(cookies.access_token);
    }
  }
  return null;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        extractJwtFromCookie,
        ExtractJwt.fromAuthHeaderAsBearerToken(),
      ]),
      ignoreExpiration: false,
      secretOrKey: (() => {
        const secret = configService.get<string>('JWT_SECRET');
        if (!secret) {
          throw new Error(
            'JWT_SECRET environment variable is missing. Application cannot start.',
          );
        }
        return secret;
      })(),
      passReqToCallback: true,
    });
  }

  async validate(
    req: any,
    payload: { sub: string; username: string; role: string; sv?: number },
  ) {
    const token = ExtractJwt.fromExtractors([
      extractJwtFromCookie,
      ExtractJwt.fromAuthHeaderAsBearerToken(),
    ])(req);

    if (token) {
      const tokenHash = createHash('sha256').update(token).digest('hex');
      const isBlocked = await this.prisma.tokenBlocklist.findUnique({
        where: { tokenHash },
      });
      if (isBlocked) {
        throw new UnauthorizedException('Token is revoked');
      }
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
    });

    if (
      !user ||
      user.deletedAt ||
      payload.sv === undefined ||
      payload.sv !== user.sessionVersion
    ) {
      throw new UnauthorizedException('User not found or deactivated');
    }

    return user;
  }
}
