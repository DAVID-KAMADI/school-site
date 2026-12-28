import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post, Put, Query, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ArrayMaxSize, IsArray, IsEmail, IsInt, IsOptional, IsString, Length, MaxLength, Min } from 'class-validator';
import type { Request, Response } from 'express';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../identity/auth-user.js';
import { CurrentUser, Public, RequirePermissions } from '../identity/decorators.js';
import type { SubscriberStatus } from './newsletter.entities.js';
import { NewslettersService } from './newsletters.service.js';
import { SubscribersService, unsubscribePage } from './subscribers.service.js';

const STATUSES: SubscriberStatus[] = ['subscribed', 'pending', 'unsubscribed'];

class SubscribeDto {
  @IsEmail({}, { message: 'Enter a full email address, like name@example.com.' })
  @MaxLength(191)
  email: string;

  /** Hidden on the page: only programs that fill in every box put something here. */
  @IsOptional() @IsString() @MaxLength(200) website?: string;
}

class LeaveDto {
  @IsEmail({}, { message: 'Enter a full email address, like name@example.com.' })
  @MaxLength(191)
  email: string;
}

class TokenDto {
  @IsString() @MaxLength(100) token: string;
}

class CreateNewsletterDto {
  @IsString() @Length(1, 200) subject: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsInt({ each: true }) postIds?: number[];
}

class UpdateNewsletterDto {
  @IsString() @Length(1, 200) subject: string;
  @IsOptional() @IsString() @MaxLength(200) preheader?: string;
  @IsString() @MaxLength(200_000) content: string;
  @IsOptional() @IsInt() @Min(1) coverImageId?: number | null;
}

class TestDto {
  @IsEmail({}, { message: 'Enter a full email address.' }) @MaxLength(191) to: string;
}

/** The sign-up in the footer, and the confirm and unsubscribe links in emails. */
@Public()
@Controller('public/newsletter')
export class PublicNewsletterController {
  constructor(private readonly subscribers: SubscribersService) {}

  /** The same reply for every address, on the list or not. */
  @Post('subscribe')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 15 * 60_000 } })
  async subscribe(@Body() dto: SubscribeDto) {
    if (!dto.website) await this.subscribers.request(dto.email);
    return { ok: true };
  }

  /** Asks for an unsubscribe link by email. The same reply for every address, on the list or not. */
  @Post('leave')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 15 * 60_000 } })
  async leave(@Body() dto: LeaveDto) {
    await this.subscribers.requestLeave(dto.email);
    return { ok: true };
  }

  @Post('check')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  check(@Body() dto: TokenDto) {
    return this.subscribers.check(dto.token);
  }

  @Post('confirm')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async confirm(@Body() dto: TokenDto) {
    await this.subscribers.confirm(dto.token);
    return { ok: true };
  }

  @Post('unsubscribe')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async unsubscribe(@Body() dto: TokenDto) {
    await this.subscribers.unsubscribe(dto.token);
    return { ok: true };
  }

  /** The mail program's own "Unsubscribe" button: Gmail and others post here without opening a page. */
  @Post('one-click')
  @HttpCode(200)
  async oneClick(@Query('t') token: string) {
    await this.subscribers.unsubscribe(token);
    return { ok: true };
  }

  /** Mail programs that open the address instead: show the page, which asks first. */
  @Get('one-click')
  oneClickPage(@Query('t') token: string, @Res() res: Response) {
    res.redirect(unsubscribePage(encodeURIComponent(String(token ?? ''))));
  }
}

/** Admin → Newsletter. */
@Controller('admin/newsletters')
@RequirePermissions('newsletters.edit')
export class AdminNewsletterController {
  constructor(
    private readonly newsletters: NewslettersService,
    private readonly subscribers: SubscribersService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  list() {
    return this.newsletters.list();
  }

  // Fixed addresses are declared before :id so they are not read as an id.
  @Get('sources')
  sources() {
    return this.newsletters.sources();
  }

  @Get('subscribers')
  subscriberList(@Query('status') status?: string, @Query('search') search?: string, @Query('page') page?: string) {
    return this.subscribers.list({
      status: STATUSES.find((s) => s === status) ?? 'subscribed',
      search: search?.slice(0, 100),
      page: Number(page) || 1,
    });
  }

  @Delete('subscribers/:id')
  @RequirePermissions('newsletters.send')
  async removeSubscriber(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthUser, @Req() req: Request) {
    await this.subscribers.remove(id);
    // The address itself is left out: they may have asked for it to be erased.
    await this.log('newsletter_subscriber.delete', 'newsletter_subscriber', id, {}, user, req);
    return { ok: true };
  }

  @Get(':id')
  get(@Param('id', ParseIntPipe) id: number) {
    return this.newsletters.get(id);
  }

  @Post()
  async create(@Body() dto: CreateNewsletterDto, @CurrentUser() user: AuthUser, @Req() req: Request) {
    const n = await this.newsletters.create(dto.subject, dto.postIds ?? [], user.id);
    await this.log('newsletter.create', 'newsletter', n.id, { subject: n.subject }, user, req);
    return n;
  }

  @Put(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateNewsletterDto) {
    return this.newsletters.update(id, dto);
  }

  @Post(':id/copy')
  async copy(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthUser, @Req() req: Request) {
    const n = await this.newsletters.copy(id, user.id);
    await this.log('newsletter.create', 'newsletter', n.id, { subject: n.subject, copiedFrom: id }, user, req);
    return n;
  }

  @Delete(':id')
  async remove(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthUser, @Req() req: Request) {
    const subject = await this.newsletters.remove(id);
    await this.log('newsletter.delete', 'newsletter', id, { subject }, user, req);
    return { ok: true };
  }

  @Get(':id/preview')
  preview(@Param('id', ParseIntPipe) id: number) {
    return this.newsletters.preview(id);
  }

  @Post(':id/test')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  test(@Param('id', ParseIntPipe) id: number, @Body() dto: TestDto, @CurrentUser() user: AuthUser) {
    return this.newsletters.sendTest(id, dto.to, user.id);
  }

  @Post(':id/send')
  @HttpCode(200)
  @RequirePermissions('newsletters.send')
  async send(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthUser, @Req() req: Request) {
    const n = await this.newsletters.send(id, user.id);
    await this.log('newsletter.send', 'newsletter', id, { subject: n.subject, recipients: n.progress.total }, user, req);
    return n;
  }

  @Post(':id/pause')
  @HttpCode(200)
  @RequirePermissions('newsletters.send')
  async pause(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthUser, @Req() req: Request) {
    const n = await this.newsletters.pause(id);
    await this.log('newsletter.pause', 'newsletter', id, { subject: n.subject }, user, req);
    return n;
  }

  /** Carry on after a pause, or try failed addresses again. */
  @Post(':id/resume')
  @HttpCode(200)
  @RequirePermissions('newsletters.send')
  async resume(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthUser, @Req() req: Request) {
    const n = await this.newsletters.resume(id);
    await this.log('newsletter.resume', 'newsletter', id, { subject: n.subject }, user, req);
    return n;
  }

  private log(action: string, entityType: string, entityId: number, details: Record<string, unknown>, user: AuthUser, req: Request) {
    return this.audit.record({ action, userId: user.id, entityType, entityId, details, ipAddress: req.ip ?? null });
  }
}
