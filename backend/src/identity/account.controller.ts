import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import type { Request, Response } from 'express';
import { AccountService, AVATAR_MAX_BYTES } from './account.service.js';
import { ownAvatarUrl, type RequestAuth } from './auth-user.js';
import { CurrentAuth } from './decorators.js';
import { MINUTE, HOUR, UserThrottle } from './user-throttle.js';

class UpdateProfileDto {
  @IsOptional() @IsString() @MaxLength(150) fullName?: string;
  @IsOptional() @IsString() @MaxLength(191) email?: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  /** Needed only when changing the email address. */
  @IsOptional() @IsString() @MaxLength(300) currentPassword?: string;
}

export const avatarUpload = FileInterceptor('file', { limits: { fileSize: AVATAR_MAX_BYTES, files: 1 } });

/** Sends a stored profile picture (private: only for signed-in people allowed to see it). */
export function sendAvatar(res: Response, stream: NodeJS.ReadableStream & { on: Function }) {
  res.setHeader('Content-Type', 'image/webp');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  stream.on('error', () => res.status(404).end());
  stream.pipe(res);
}

/** "My profile" for everyone who signs in: staff (Admin → My account) and applicants (/apply/profile). */
@Controller('account')
export class AccountController {
  constructor(private readonly account: AccountService) {}

  @Get('profile')
  profile(@CurrentAuth() auth: RequestAuth) {
    return this.account.profile(auth.user.id);
  }

  @UserThrottle({ limit: 20, ttl: MINUTE })
  @Patch('profile')
  update(@CurrentAuth() auth: RequestAuth, @Body() dto: UpdateProfileDto, @Req() req: Request) {
    return this.account.updateOwn(auth.user.id, dto, req.ip ?? null);
  }

  @Get('avatar')
  async avatar(@CurrentAuth() auth: RequestAuth, @Res() res: Response) {
    const stream = await this.account.avatar(auth.user.id);
    if (!stream) throw new NotFoundException('No picture.');
    sendAvatar(res, stream);
  }

  @UserThrottle({ limit: 10, ttl: MINUTE }, { limit: 40, ttl: HOUR })
  @Post('avatar')
  @HttpCode(200)
  @UseInterceptors(avatarUpload)
  async uploadAvatar(@CurrentAuth() auth: RequestAuth, @UploadedFile() file: { buffer: Buffer; size: number }, @Req() req: Request) {
    const at = await this.account.setAvatar(auth.user.id, file, auth.user.id, req.ip ?? null);
    return { avatarUrl: ownAvatarUrl(at) };
  }

  @Delete('avatar')
  async removeAvatar(@CurrentAuth() auth: RequestAuth, @Req() req: Request) {
    await this.account.removeAvatar(auth.user.id, auth.user.id, req.ip ?? null);
    return { avatarUrl: null };
  }

  @Get('sessions')
  sessions(@CurrentAuth() auth: RequestAuth) {
    return this.account.listSessions(auth.user.id, auth.sessionId);
  }

  @Delete('sessions/:id')
  async endSession(@CurrentAuth() auth: RequestAuth, @Param('id') id: string, @Req() req: Request) {
    await this.account.endSession(auth.user.id, String(id).slice(0, 64), auth.sessionId, req.ip ?? null);
    return { ok: true };
  }
}
