import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import * as argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { DataSource, Not, type Repository } from 'typeorm';
import { PrivateStorage } from '../admissions/private-storage.js';
import { AuditService } from '../audit/audit.service.js';
import { ownAvatarUrl } from './auth-user.js';
import { Session } from './entities/session.entity.js';
import { AccountType, User } from './entities/user.entity.js';
import { UsersService } from './users.service.js';

/** Largest picture accepted; it is shrunk to AVATAR_SIZE square before saving. */
export const AVATAR_MAX_BYTES = 8 * 1024 * 1024;
const AVATAR_SIZE = 384;


const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Same rule as the application form: Kenyan or international numbers. */
const PHONE = /^\+?[0-9][0-9 -]{6,18}[0-9]$/;

export interface AccountChanges {
  fullName?: string;
  email?: string;
  phone?: string | null;
}

/**
 * Things every signed-in person can do to their own account (staff and applicants alike):
 * their name, email, phone and picture, and the devices they are signed in on.
 * Staff tools for someone else's account reuse the picture and detail helpers.
 */
@Injectable()
export class AccountService {
  private readonly storage = new PrivateStorage();

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    @InjectDataSource() private readonly db: DataSource,
    private readonly usersService: UsersService,
    private readonly audit: AuditService,
  ) {}

  /** True when an applicant has sent in an application: their name and email are then on record. */
  async detailsLocked(user: Pick<User, 'id' | 'accountType'>): Promise<boolean> {
    if (user.accountType !== AccountType.Applicant) return false;
    const rows: { n: string }[] = await this.db.query(
      "SELECT COUNT(*) AS n FROM applications WHERE applicant_id = ? AND status NOT IN ('draft')",
      [user.id],
    );
    return Number(rows[0]?.n ?? 0) > 0;
  }

  async profile(userId: number) {
    const user = await this.users.findOneBy({ id: userId });
    if (!user) throw new NotFoundException('Account not found.');
    return {
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      phone: user.phone,
      accountType: user.accountType,
      avatarUrl: ownAvatarUrl(user.avatarUpdatedAt),
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt,
      passwordChangedAt: user.passwordChangedAt,
      twoFactorEnabled: user.twoFactorEnabledAt !== null,
      detailsLocked: await this.detailsLocked(user),
    };
  }

  /** Someone changing their own details. A new email needs their current password. */
  async updateOwn(userId: number, input: AccountChanges & { currentPassword?: string }, ip: string | null) {
    const user = await this.usersService.findByIdWithSecrets(userId);
    if (!user) throw new NotFoundException('Account not found.');
    const changes = this.clean(input, user);
    if ((changes.fullName !== undefined || changes.email !== undefined) && (await this.detailsLocked(user)))
      throw new ForbiddenException(
        'Your application has been submitted, so your name and email can only be changed by the admissions office. Please contact them.',
      );
    if (changes.email !== undefined) {
      if (!input.currentPassword || !(await argon2.verify(user.passwordHash, input.currentPassword)))
        throw new UnauthorizedException('Enter your current password to change your email address.');
    }
    await this.apply(user.id, changes);
    await this.audit.record({
      action: 'account.profile_updated',
      userId,
      entityType: 'user',
      entityId: userId,
      details: { fields: Object.keys(changes) },
      ipAddress: ip,
    });
    return this.profile(userId);
  }

  /** Validates and trims changes; returns only what actually differs. */
  clean(input: AccountChanges, current: Pick<User, 'fullName' | 'email' | 'phone'>): AccountChanges {
    const out: AccountChanges = {};
    if (input.fullName !== undefined) {
      const name = input.fullName.replace(/\s+/g, ' ').trim();
      if (name.length < 2 || name.length > 150) throw new BadRequestException('Enter a name of 2 to 150 characters.');
      if (name !== current.fullName) out.fullName = name;
    }
    if (input.email !== undefined) {
      const email = input.email.trim().toLowerCase();
      if (!EMAIL.test(email) || email.length > 191) throw new BadRequestException('Enter a valid email address.');
      if (email !== current.email) out.email = email;
    }
    if (input.phone !== undefined) {
      const phone = (input.phone ?? '').trim();
      if (phone && !PHONE.test(phone)) throw new BadRequestException('Enter a valid phone number, e.g. 0712 345 678 or +254 712 345 678.');
      if ((phone || null) !== current.phone) out.phone = phone || null;
    }
    return out;
  }

  /** Saves already-cleaned changes, refusing an email another account uses. */
  async apply(userId: number, changes: AccountChanges) {
    if (!Object.keys(changes).length) return;
    if (changes.email && (await this.users.exists({ where: { email: changes.email, id: Not(userId) } })))
      throw new ConflictException('Another account already uses that email address.');
    await this.users.update(userId, changes);
  }

  // ---------- Profile pictures ----------

  /** Squares, shrinks and saves a picture (JPG, PNG, WebP, HEIC…); replaces the old one. */
  async setAvatar(userId: number, file: { buffer?: Buffer; size?: number } | undefined, actorId: number, ip: string | null) {
    if (!file?.buffer?.length) throw new BadRequestException('Choose a picture to upload.');
    if (file.buffer.length > AVATAR_MAX_BYTES) throw new BadRequestException('The picture must be 8 MB or smaller.');
    let webp: Buffer;
    try {
      webp = await sharp(file.buffer, { limitInputPixels: 60_000_000 })
        .rotate()
        .resize(AVATAR_SIZE, AVATAR_SIZE, { fit: 'cover', position: sharp.strategy.attention })
        .webp({ quality: 82 })
        .toBuffer();
    } catch {
      throw new BadRequestException('That file is not a picture we can read. Use a JPG, PNG or WebP photo.');
    }
    const old = await this.avatarKey(userId);
    const key = `avatars/${userId}-${randomBytes(6).toString('hex')}.webp`;
    await this.storage.put(key, webp);
    await this.users.update(userId, { avatarKey: key, avatarUpdatedAt: new Date() });
    if (old) await this.storage.remove(old).catch(() => undefined);
    await this.audit.record({
      action: actorId === userId ? 'account.avatar_changed' : 'user.avatar_changed',
      userId: actorId,
      entityType: 'user',
      entityId: userId,
      ipAddress: ip,
    });
    const user = await this.users.findOneByOrFail({ id: userId });
    return user.avatarUpdatedAt;
  }

  async removeAvatar(userId: number, actorId: number, ip: string | null) {
    const old = await this.avatarKey(userId);
    await this.users.update(userId, { avatarKey: null, avatarUpdatedAt: null });
    if (old) await this.storage.remove(old).catch(() => undefined);
    await this.audit.record({
      action: actorId === userId ? 'account.avatar_removed' : 'user.avatar_removed',
      userId: actorId,
      entityType: 'user',
      entityId: userId,
      ipAddress: ip,
    });
  }

  /** The picture as a stream, or null when there is none. */
  async avatar(userId: number) {
    const key = await this.avatarKey(userId);
    return key ? this.storage.read(key) : null;
  }

  private async avatarKey(userId: number): Promise<string | null> {
    const row = await this.users
      .createQueryBuilder('u')
      .select('u.id')
      .addSelect('u.avatarKey')
      .where('u.id = :id', { id: userId })
      .getOne();
    return row?.avatarKey ?? null;
  }

  // ---------- Signed-in devices ----------

  async listSessions(userId: number, currentSessionId: string) {
    const rows = await this.sessions.find({
      where: { user: { id: userId } },
      order: { lastSeenAt: 'DESC' },
      take: 20,
    });
    return rows
      .filter((s) => !s.replacedAt && s.expiresAt.getTime() > Date.now())
      .map((s) => ({
        // The stored id is already a hash of the cookie, so it cannot be used to sign in.
        id: s.id,
        current: s.id === currentSessionId,
        device: describeDevice(s.userAgent),
        ipAddress: s.ipAddress,
        signedInAt: s.createdAt,
        lastSeenAt: s.lastSeenAt,
      }));
  }

  async endSession(userId: number, sessionId: string, currentSessionId: string, ip: string | null) {
    if (sessionId === currentSessionId) throw new BadRequestException('Use “Sign out” to end this session.');
    const res = await this.sessions.delete({ id: sessionId, user: { id: userId } });
    if (!res.affected) throw new NotFoundException('That session has already ended.');
    await this.audit.record({ action: 'account.session_ended', userId, ipAddress: ip });
  }
}

/** "Chrome on Windows", "Safari on iPhone"… from a user-agent string. */
export function describeDevice(ua: string | null): string {
  if (!ua) return 'Unknown device';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /SamsungBrowser/.test(ua)
        ? 'Samsung Internet'
        : /Firefox\//.test(ua)
          ? 'Firefox'
          : /Chrome\//.test(ua)
            ? 'Chrome'
            : /Safari\//.test(ua)
              ? 'Safari'
              : 'Browser';
  const os = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Mac OS X|Macintosh/.test(ua)
            ? 'Mac'
            : /Linux/.test(ua)
              ? 'Linux'
              : 'unknown system';
  return `${browser} on ${os}`;
}
