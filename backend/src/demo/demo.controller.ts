import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import * as express from 'express';
import type { Response } from 'express';
import { Role } from '../generated/prisma/client';
import { DemoService } from './demo.service';

class DemoLoginDto {
  @IsEnum(Role)
  role!: Role;
}

class DemoRegisterDto {
  @IsString()
  @MinLength(3)
  @MaxLength(30)
  @Matches(/^[a-zA-Z0-9_-]+$/, {
    message: 'Username can only contain letters, numbers, underscores, and hyphens',
  })
  username!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(60)
  displayName!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(72)
  password!: string;

  @IsOptional()
  @IsIn(['EDITOR', 'VIEWER'])
  role?: 'EDITOR' | 'VIEWER';
}

@Controller('api/demo')
export class DemoController {
  constructor(private readonly demoService: DemoService) {}

  private setAuthCookie(res: Response, token: string) {
    const secure =
      process.env.NODE_ENV === 'production' ||
      process.env.COOKIE_SECURE === 'true';
    res.cookie('access_token', token, {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      maxAge: 24 * 60 * 60 * 1000,
      path: '/',
    });
  }

  @Get('status')
  getStatus() {
    return this.demoService.getStatus();
  }

  @Post('login')
  @Throttle({ global: { ttl: 60000, limit: 30 } })
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() dto: DemoLoginDto,
    @Req() req: express.Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ipAddress = req.ip || req.socket.remoteAddress || null;
    const result = await this.demoService.demoLogin(dto.role, ipAddress);
    this.setAuthCookie(res, result.access_token);
    return { user: result.user };
  }

  @Post('register')
  @Throttle({ global: { ttl: 60000, limit: 15 } })
  async register(
    @Body() dto: DemoRegisterDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.demoService.demoRegister(dto);
    this.setAuthCookie(res, result.access_token);
    return { user: result.user };
  }

  @Post('reset')
  @HttpCode(HttpStatus.OK)
  reset(
    @Headers('x-demo-reset-secret') headerSecret?: string,
    @Headers('authorization') authHeader?: string,
  ) {
    const bearer = authHeader?.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : undefined;
    return this.demoService.resetDemo(headerSecret || bearer);
  }
}
