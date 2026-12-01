import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
  Headers,
  UnauthorizedException,
  ConflictException,
  GoneException,
} from '@nestjs/common';
import * as express from 'express';
import type { Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { UpdateProfileDto } from './dto/update-profile.dto';

@Controller('api/auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Get('me')
  @UseGuards(JwtAuthGuard)
  async me(@Req() req: express.Request & { user: { id: string } }) {
    return this.authService.me(req.user.id);
  }

  @Post('register')
  register() {
    throw new GoneException(
      'Self-registration is disabled. Use the one-time bootstrap endpoint.',
    );
  }

  /** One-time bootstrap endpoint for the first administrator account. */
  @Post('bootstrap')
  async bootstrap(
    @Body() registerDto: RegisterDto,
    @Res({ passthrough: true }) res: Response,
    @Headers('x-bootstrap-key') bootstrapKey?: string,
  ) {
    const secret =
      process.env.BOOTSTRAP_SECRET ?? process.env.REGISTRATION_SECRET;
    if (!secret || bootstrapKey !== secret) {
      throw new UnauthorizedException('Valid bootstrap key required.');
    }
    if ((await this.authService.getUserCount()) > 0) {
      throw new ConflictException('Bootstrap has already been completed.');
    }
    const result = await this.authService.register(registerDto, true);
    this.setAuthCookie(res, result.access_token);
    return { user: result.user };
  }

  @Post('login')
  @Throttle({ global: { ttl: 60000, limit: 10 } })
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() loginDto: LoginDto,
    @Res({ passthrough: true }) res: Response,
    @Req() req: express.Request,
  ) {
    const ipAddress = req.ip || req.socket.remoteAddress || null;
    const result = await this.authService.login(loginDto, ipAddress);
    this.setAuthCookie(res, result.access_token);
    return { user: result.user };
  }

  private setAuthCookie(res: Response, token: string) {
    res.cookie('access_token', token, {
      httpOnly: true,
      secure: this.isSecureCookie(),
      sameSite: 'lax',
      maxAge: 24 * 60 * 60 * 1000, // 1 day
      path: '/',
    });
  }

  private isSecureCookie() {
    if (
      process.env.NODE_ENV === 'production' &&
      process.env.COOKIE_SECURE !== 'true'
    ) {
      throw new Error('COOKIE_SECURE=true is required in production.');
    }
    return (
      process.env.NODE_ENV === 'production' ||
      process.env.COOKIE_SECURE === 'true'
    );
  }

  @Patch('change-password')
  @UseGuards(JwtAuthGuard)
  changePassword(
    @Body() changePasswordDto: ChangePasswordDto,
    @Req() req: express.Request & { user: { id: string } },
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.authService
      .changePassword(
        req.user.id,
        changePasswordDto.currentPassword,
        changePasswordDto.newPassword,
      )
      .then(({ access_token, success }) => {
        this.setAuthCookie(res, access_token);
        return { success };
      });
  }

  @Patch('profile')
  @UseGuards(JwtAuthGuard)
  updateProfile(
    @Body() updateProfileDto: UpdateProfileDto,
    @Req() req: express.Request & { user: { id: string } },
  ) {
    return this.authService.updateProfile(
      req.user.id,
      updateProfileDto.displayName,
      updateProfileDto.avatarSeed,
      updateProfileDto.avatarImage,
    );
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(
    @Req() req: express.Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const secure = this.isSecureCookie();
    res.clearCookie('access_token', {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: '/',
    });
    const cookies = req.cookies as Record<string, string> | undefined;
    const authHeader = req.headers.authorization;
    const token = cookies?.access_token || authHeader?.replace('Bearer ', '');
    if (token) {
      await this.authService.logout(token);
    }
    return { success: true };
  }
}
