import { BadRequestException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { randomBytes } from 'node:crypto';
import { LessThan, Like, type Repository } from 'typeorm';
import { maskEmail } from '../account-recovery/password-reset.service.js';
import { SiteSetting } from '../cms/entities/site-setting.entity.js';
import { MessagingService } from '../messaging/messaging.service.js';
import { NewsletterSubscriber, type SubscriberStatus } from './newsletter.entities.js';

/** Asking again sooner than this sends nothing new. */
const RESEND_GAP_MS = 5 * 60_000;
const DAY_MS = 24 * 3_600_000;
/** Confirmation emails one address can be sent in a day, and the same again for unsubscribe links. */
const MAX_SENDS_PER_DAY = 3;
/** Sign-ups never confirmed are deleted after this long. */
const PENDING_DAYS = 30;
const PAGE_SIZE = 50;

const INVALID_LINK = 'This link is not valid any more. If you want our newsletter, sign up again at the bottom of any page.';

/** Tokens are 32 random bytes in base64url. Anything else is not worth a database lookup. */
const looksLikeToken = (t: unknown): t is string => typeof t === 'string' && /^[A-Za-z0-9_-]{43}$/.test(t);

/** Which send of the day the next one would be, or null if this address has had enough for now. */
function nextSend(sentAt: Date | null, sends: number): number | null {
  const since = sentAt ? Date.now() - sentAt.getTime() : Infinity;
  const recent = since < DAY_MS ? sends : 0;
  return since < RESEND_GAP_MS || recent >= MAX_SENDS_PER_DAY ? null : recent + 1;
}

export const siteOrigin = () => (process.env.FRONTEND_ORIGIN || 'http://localhost:4300').replace(/\/$/, '');
/** The token goes after # so it is not kept in web logs or passed on as a referrer. */
export const unsubscribePage = (token: string) => `${siteOrigin()}/newsletter/unsubscribe#${token}`;

/**
 * Newsletter subscribers. Signing up in the footer sends an email with a link; only people who confirm get
 * newsletters, so nobody can be signed up by someone else. The reply never tells whether an address is
 * already on the list.
 */
@Injectable()
export class SubscribersService {
  private readonly logger = new Logger(SubscribersService.name);

  constructor(
    @InjectRepository(NewsletterSubscriber) private readonly subscribers: Repository<NewsletterSubscriber>,
    @InjectRepository(SiteSetting) private readonly settings: Repository<SiteSetting>,
    private readonly messaging: MessagingService,
  ) {}

  /** Checks sign-up is open, then does the rest after the reply, so its timing tells nothing either. */
  async request(email: string): Promise<void> {
    const form = await this.settings.findOneBy({ key: 'newsletter.signup_form' });
    const enabled = (form?.value as { enabled?: boolean } | null)?.enabled !== false;
    if (!enabled || !(await this.messaging.emailIsReady()))
      throw new ServiceUnavailableException('Newsletter sign-up is not available at the moment. Please try again later.');
    void this.subscribe(email).catch((err: Error) => this.logger.error('Newsletter sign-up failed', err.stack));
  }

  /** Exposed for tests; normal callers use request(). */
  async subscribe(input: string): Promise<'sent' | 'skipped'> {
    const email = input.trim().toLowerCase();
    await this.subscribers
      .createQueryBuilder()
      .insert()
      .values({ email, status: 'pending', token: randomBytes(32).toString('base64url') })
      .orIgnore()
      .updateEntity(false)
      .execute();
    const row = await this.subscribers.findOneByOrFail({ email });
    if (row.status === 'subscribed') return 'skipped';

    const confirmSends = nextSend(row.confirmSentAt, row.confirmSends);
    if (!confirmSends) return 'skipped';
    await this.subscribers.update(row.id, { status: 'pending', confirmSentAt: new Date(), confirmSends });

    const name = await this.institutionName();
    const body = (link: string) =>
      [
        'Hello,',
        `Please confirm that you want to receive the ${name ? `${name} ` : ''}newsletter at this address:\n${link}`,
        'If you did not ask for this, ignore this email and you will not hear from us again.',
        name,
      ]
        .filter(Boolean)
        .join('\n\n');
    const page = `${siteOrigin()}/newsletter/confirm`;
    await this.messaging.email(email, 'Confirm your newsletter subscription', body(`${page}#${row.token}`), {
      purpose: 'newsletter',
      sentById: null,
      loggedText: body(`${page}#(link hidden)`),
    });
    return 'sent';
  }

  /**
   * Unsubscribing from the website, without a newsletter at hand: the address is sent its own unsubscribe link,
   * so nobody can take someone else off the list. Works even when sign-up is switched off.
   */
  async requestLeave(email: string): Promise<void> {
    if (!(await this.messaging.emailIsReady()))
      throw new ServiceUnavailableException(
        'We cannot send the link at the moment. Please try again later, or use the Unsubscribe link at the bottom of any of our newsletters.',
      );
    void this.sendLeaveLink(email).catch((err: Error) => this.logger.error('Newsletter unsubscribe link failed', err.stack));
  }

  /** Exposed for tests; normal callers use requestLeave(). */
  async sendLeaveLink(input: string): Promise<'sent' | 'skipped'> {
    const row = await this.subscribers.findOneBy({ email: input.trim().toLowerCase() });
    if (row?.status !== 'subscribed') return 'skipped';
    const leaveSends = nextSend(row.leaveSentAt, row.leaveSends);
    if (!leaveSends) return 'skipped';
    await this.subscribers.update(row.id, { leaveSentAt: new Date(), leaveSends });

    const name = await this.institutionName();
    const body = (link: string) =>
      [
        'Hello,',
        `To stop receiving the ${name ? `${name} ` : ''}newsletter at this address, open this link:\n${link}`,
        'If you did not ask for this, ignore this email and nothing will change.',
        name,
      ]
        .filter(Boolean)
        .join('\n\n');
    await this.messaging.email(row.email, 'Unsubscribe from our newsletter', body(unsubscribePage(row.token)), {
      purpose: 'newsletter',
      sentById: null,
      loggedText: body(unsubscribePage('(link hidden)')),
    });
    return 'sent';
  }

  /** What a link is for, so the page can show whose subscription it changes. */
  async check(token: unknown): Promise<{ valid: false } | { valid: true; email: string; status: SubscriberStatus }> {
    const row = looksLikeToken(token) ? await this.subscribers.findOneBy({ token }) : null;
    return row ? { valid: true, email: maskEmail(row.email), status: row.status } : { valid: false };
  }

  async confirm(token: unknown): Promise<void> {
    const row = await this.byToken(token);
    // Only a sign-up waiting for confirmation: an old email must not re-subscribe someone who left.
    if (row.status === 'unsubscribed') throw new BadRequestException(INVALID_LINK);
    await this.subscribers.update(
      { id: row.id, status: 'pending' },
      { status: 'subscribed', confirmedAt: new Date(), unsubscribedAt: null },
    );
  }

  async unsubscribe(token: unknown): Promise<void> {
    const row = await this.byToken(token);
    if (row.status !== 'unsubscribed')
      await this.subscribers.update(row.id, { status: 'unsubscribed', unsubscribedAt: new Date() });
  }

  private async byToken(token: unknown) {
    const row = looksLikeToken(token) ? await this.subscribers.findOneBy({ token }) : null;
    if (!row) throw new BadRequestException(INVALID_LINK);
    return row;
  }

  // Admin

  async counts(): Promise<Record<SubscriberStatus, number>> {
    const rows = await this.subscribers
      .createQueryBuilder('s')
      .select('s.status', 'status')
      .addSelect('COUNT(*)', 'n')
      .groupBy('s.status')
      .getRawMany<{ status: SubscriberStatus; n: string }>();
    const out = { pending: 0, subscribed: 0, unsubscribed: 0 };
    for (const r of rows) out[r.status] = Number(r.n);
    return out;
  }

  async list(q: { status: SubscriberStatus; search?: string; page?: number }) {
    const search = q.search?.trim().replace(/[\\%_]/g, '\\$&');
    const where = { status: q.status, ...(search ? { email: Like(`%${search}%`) } : {}) };
    const total = await this.subscribers.countBy(where);
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const page = Math.min(Math.max(1, Math.floor(q.page || 1)), pages);
    const rows = await this.subscribers.find({
      where,
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    });
    return {
      items: rows.map(({ id, email, status, createdAt, confirmedAt, unsubscribedAt }) => ({
        id,
        email,
        status,
        createdAt,
        confirmedAt,
        unsubscribedAt,
      })),
      total,
      page,
      pages,
      counts: await this.counts(),
    };
  }

  /** Deletes the address for good (e.g. when someone asks for their data to be erased). */
  async remove(id: number): Promise<void> {
    const { affected } = await this.subscribers.delete(id);
    if (!affected) throw new NotFoundException('That subscriber is no longer in the list.');
  }

  /** Addresses nobody confirmed are not ours to keep. */
  @Cron(CronExpression.EVERY_DAY_AT_4AM)
  async purgePending(): Promise<void> {
    const before = new Date(Date.now() - PENDING_DAYS * DAY_MS);
    await this.subscribers.delete({ status: 'pending', createdAt: LessThan(before), confirmSentAt: LessThan(before) });
  }

  private async institutionName() {
    const row = await this.settings.findOneBy({ key: 'institution.name' });
    return typeof row?.value === 'string' ? row.value : '';
  }
}
