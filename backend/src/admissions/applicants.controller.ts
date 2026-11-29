import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import type { Request, Response } from 'express';
import { In, type Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../identity/auth-user.js';
import { CurrentUser, RequirePermissions } from '../identity/decorators.js';
import { AccountType, UserStatus } from '../identity/entities/user.entity.js';
import { SessionsService } from '../identity/sessions.service.js';
import { UsersService } from '../identity/users.service.js';
import { avatarUpload, sendAvatar } from '../identity/account.controller.js';
import { AccountService } from '../identity/account.service.js';
import { COUNTIES, COUNTRIES } from './application-schemas.js';
import { ApplicationsService } from './applications.service.js';
import { Application } from './entities/application.entity.js';

class EditApplicantDto {
  @IsOptional() @IsString() @MaxLength(150) fullName?: string;
  @IsOptional() @IsString() @MaxLength(191) email?: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
}

/** URL staff use for an applicant's picture (the time makes browsers fetch a new one). */
const staffAvatarUrl = (id: number, at: Date | null) => (at ? `/api/v1/admin/applicants/${id}/avatar?v=${at.getTime()}` : null);

class ApplicantStatusDto {
  @IsEnum([UserStatus.Active, UserStatus.Disabled])
  status: UserStatus.Active | UserStatus.Disabled;
}

/**
 * Admissions → Applicants: the accounts people create to apply. Kept apart from staff users,
 * and limited to what admissions needs: see who has registered, disable an account, reset a password.
 */
@Controller('admin/applicants')
@RequirePermissions('applicants.manage')
export class ApplicantsController {
  constructor(
    private readonly users: UsersService,
    private readonly sessions: SessionsService,
    private readonly audit: AuditService,
    @InjectRepository(Application)
    private readonly applications: Repository<Application>,
    private readonly account: AccountService,
    private readonly applicationsService: ApplicationsService,
  ) {}

  @Get()
  async list(@Query('search') search = '', @Query('page') pageRaw = '1') {
    const page = Math.max(1, Number(pageRaw) || 1);
    const pageSize = 25;
    const [users, total] = await this.users.listPortalAccounts(
      AccountType.Applicant,
      search.slice(0, 100),
      page,
      pageSize,
    );
    const apps = users.length
      ? await this.applications.find({
          where: { applicant: { id: In(users.map((u) => u.id)) } },
          relations: { applicant: true, programme: true },
          order: { id: 'DESC' },
        })
      : [];
    return {
      total,
      page,
      pageSize,
      items: users.map((u) => {
        const app = apps.find((a) => a.applicant.id === u.id) ?? null;
        return {
          id: u.id,
          fullName: u.fullName,
          email: u.email,
          phone: u.phone,
          avatarUrl: staffAvatarUrl(u.id, u.avatarUpdatedAt),
          status: u.status,
          lockedUntil: u.lockedUntil,
          lastLoginAt: u.lastLoginAt,
          createdAt: u.createdAt,
          application: app && {
            id: app.id,
            applicationNumber: app.applicationNumber,
            status: app.status,
            programme: app.programme?.name ?? null,
          },
        };
      }),
    };
  }

  /** One applicant: account details, picture, and the personal details / next of kin on their latest application. */
  @Get(':id')
  async detail(@Param('id', ParseIntPipe) id: number) {
    const u = await this.users.findOfType(id, AccountType.Applicant);
    return {
      account: {
        id: u.id,
        fullName: u.fullName,
        email: u.email,
        phone: u.phone,
        status: u.status,
        avatarUrl: staffAvatarUrl(u.id, u.avatarUpdatedAt),
        createdAt: u.createdAt,
        lastLoginAt: u.lastLoginAt,
        lockedUntil: u.lockedUntil,
      },
      application: await this.applicationsService.staffApplicantSections(id),
      choices: { countries: COUNTRIES, counties: COUNTIES },
    };
  }

  @Patch(':id')
  async edit(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: EditApplicantDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ) {
    const u = await this.users.findOfType(id, AccountType.Applicant);
    const changes = this.account.clean(dto, u);
    await this.account.apply(id, changes);
    if (Object.keys(changes).length)
      await this.audit.record({
        action: 'applicant.updated',
        userId: actor.id,
        entityType: 'user',
        entityId: id,
        details: { fields: Object.keys(changes) },
        ipAddress: req.ip,
      });
    return this.detail(id);
  }

  @Put(':id/sections/:key')
  async editSection(
    @Param('id', ParseIntPipe) id: number,
    @Param('key') key: string,
    @Body() body: { data?: unknown },
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ) {
    if (key !== 'personal' && key !== 'nextOfKin') throw new BadRequestException('Only personal details and next of kin can be edited here.');
    await this.users.findOfType(id, AccountType.Applicant);
    await this.applicationsService.staffSaveSection(id, key, body?.data ?? {}, actor.id, req.ip ?? null);
    return this.detail(id);
  }

  @Get(':id/avatar')
  async avatar(@Param('id', ParseIntPipe) id: number, @Res() res: Response) {
    await this.users.findOfType(id, AccountType.Applicant);
    const stream = await this.account.avatar(id);
    if (!stream) throw new NotFoundException('No picture.');
    sendAvatar(res, stream);
  }

  @Post(':id/avatar')
  @HttpCode(200)
  @UseInterceptors(avatarUpload)
  async uploadAvatar(
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: { buffer: Buffer; size: number },
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ) {
    await this.users.findOfType(id, AccountType.Applicant);
    const at = await this.account.setAvatar(id, file, actor.id, req.ip ?? null);
    return { avatarUrl: staffAvatarUrl(id, at) };
  }

  @Delete(':id/avatar')
  async removeAvatar(@Param('id', ParseIntPipe) id: number, @CurrentUser() actor: AuthUser, @Req() req: Request) {
    await this.users.findOfType(id, AccountType.Applicant);
    await this.account.removeAvatar(id, actor.id, req.ip ?? null);
    return { avatarUrl: null };
  }

  @Patch(':id/status')
  async setStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ApplicantStatusDto,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ) {
    await this.users.findOfType(id, AccountType.Applicant);
    await this.users.update(id, { status: dto.status });
    if (dto.status !== UserStatus.Active)
      await this.sessions.revokeAllForUser(id);
    await this.audit.record({
      action: 'applicant.status',
      userId: actor.id,
      entityType: 'user',
      entityId: id,
      details: { status: dto.status },
      ipAddress: req.ip,
    });
    return { ok: true };
  }

  @Post(':id/reset-password')
  @HttpCode(200)
  async resetPassword(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ) {
    await this.users.findOfType(id, AccountType.Applicant);
    const temporaryPassword = this.users.generatePassword();
    await this.users.setPassword(id, temporaryPassword);
    await this.sessions.revokeAllForUser(id);
    await this.audit.record({
      action: 'applicant.password_reset',
      userId: actor.id,
      entityType: 'user',
      entityId: id,
      ipAddress: req.ip,
    });
    return { temporaryPassword };
  }
}
