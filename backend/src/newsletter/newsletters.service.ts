import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { DataSource, In, IsNull, LessThan, LessThanOrEqual, type Repository } from 'typeorm';
import { BlogPost, BlogPostStatus } from '../blog/entities/blog-post.entity.js';
import { htmlToText, sanitizeRichText } from '../cms/blocks/rich-text.js';
import { MediaUsage } from '../cms/entities/media-usage.entity.js';
import { Media } from '../cms/entities/media.entity.js';
import { SiteSetting } from '../cms/entities/site-setting.entity.js';
import { MediaService, type MediaView } from '../cms/media/media.service.js';
import { type BulkMailer, MessagingService } from '../messaging/messaging.service.js';
import type { InlineImage } from '../messaging/providers.js';
import {
  type EmailBrand,
  escapeHtml,
  newsletterHtml,
  newsletterText,
  type NewsletterContent,
  UNSUBSCRIBE_PLACEHOLDER,
} from './newsletter-email.js';
import { Newsletter, NewsletterRecipient, type RecipientStatus } from './newsletter.entities.js';
import { siteOrigin, SubscribersService, unsubscribePage } from './subscribers.service.js';

/** Emails on their way at the same time: quick, without flooding the mail server. */
const PARALLEL = 3;
/** An email "being sent" for longer than this was cut off by a restart. */
const STUCK_MS = 10 * 60_000;
/** Bigger originals are replaced by a smaller version, so the email opens quickly on a phone. */
const MAX_COVER_BYTES = 1_000_000;

const DEFAULT_COLORS: EmailBrand['colors'] = { primary: '#0033a0', action: '#0345bf', accent: '#ef6d00', footer: '#001a5c' };

export interface NewsletterInput {
  subject: string;
  preheader?: string;
  content: string;
  coverImageId?: number | null;
}

/**
 * Newsletters: written as drafts, then sent in the background. Everyone on the list when sending starts gets
 * a row in newsletter_recipients, and each row is claimed before its email goes out. So a restart carries on
 * where it stopped, and nobody gets the same newsletter twice, even with two API processes on one database.
 */
@Injectable()
export class NewslettersService {
  private readonly logger = new Logger(NewslettersService.name);
  private readonly running = new Set<number>();

  constructor(
    @InjectRepository(Newsletter) private readonly newsletters: Repository<Newsletter>,
    @InjectRepository(NewsletterRecipient) private readonly recipients: Repository<NewsletterRecipient>,
    @InjectRepository(BlogPost) private readonly posts: Repository<BlogPost>,
    @InjectRepository(Media) private readonly media: Repository<Media>,
    @InjectRepository(MediaUsage) private readonly mediaUsage: Repository<MediaUsage>,
    @InjectRepository(SiteSetting) private readonly settings: Repository<SiteSetting>,
    private readonly dataSource: DataSource,
    private readonly mediaService: MediaService,
    private readonly subscribers: SubscribersService,
    private readonly messaging: MessagingService,
  ) {}

  // Writing

  async list() {
    const rows = await this.newsletters.find({ relations: { sentBy: true }, order: { updatedAt: 'DESC' } });
    const progress = await this.progress(rows.map((n) => n.id));
    return {
      items: rows.map((n) => ({
        id: n.id,
        subject: n.subject,
        status: n.status,
        updatedAt: n.updatedAt,
        sentAt: n.sentAt,
        sentBy: n.sentBy?.fullName ?? null,
        progress: progress.get(n.id)!,
      })),
      subscribers: await this.subscribers.counts(),
      emailReady: await this.messaging.emailIsReady(),
    };
  }

  async get(id: number) {
    const n = await this.find(id);
    const failures = await this.recipients.find({
      where: { newsletter: { id }, status: 'failed' },
      relations: { subscriber: true },
      take: 50,
    });
    return {
      id: n.id,
      subject: n.subject,
      preheader: n.preheader,
      content: n.content,
      status: n.status,
      pauseReason: n.pauseReason,
      startedAt: n.startedAt,
      sentAt: n.sentAt,
      updatedAt: n.updatedAt,
      sentBy: n.sentBy?.fullName ?? null,
      coverImage: n.coverImage ? this.mediaService.view(n.coverImage) : null,
      progress: (await this.progress([id])).get(id)!,
      failures: failures.map((f) => ({ email: f.subscriber?.email ?? 'Removed subscriber', error: f.error })),
      subscribers: (await this.subscribers.counts()).subscribed,
      emailReady: await this.messaging.emailIsReady(),
      siteUrl: siteOrigin(),
    };
  }

  /** Published blog posts to start a newsletter from. */
  async sources() {
    const posts = await this.published({ take: 20 });
    return posts.map((p) => ({ id: p.id, title: p.title, publishedAt: p.publishedAt }));
  }

  /** A new draft: empty, or filled in with the chosen blog posts. */
  async create(subject: string, postIds: number[], userId: number) {
    let content = '';
    let coverImage: Media | null = null;
    if (postIds.length) {
      const posts = await this.published({ ids: postIds });
      content = posts
        .map(
          (p) =>
            `<h2>${escapeHtml(p.title)}</h2><p>${escapeHtml(p.excerpt || shorten(htmlToText(p.content), 280, true))}</p>` +
            `<p><a href="/blog/${encodeURIComponent(p.slug)}">Read more</a></p>`,
        )
        .join('');
      coverImage = posts.find((p) => p.coverImage)?.coverImage ?? null;
    }
    const n = await this.newsletters.save(
      this.newsletters.create({ subject: requireSubject(subject), content: sanitizeRichText(content), coverImage, createdBy: { id: userId } }),
    );
    await this.recordUsage(n.id, coverImage?.id ?? null);
    return this.get(n.id);
  }

  async copy(id: number, userId: number) {
    const n = await this.find(id);
    const saved = await this.newsletters.save(
      this.newsletters.create({
        subject: shorten(`${n.subject} (copy)`, 200),
        preheader: n.preheader,
        content: n.content,
        coverImage: n.coverImage,
        createdBy: { id: userId },
      }),
    );
    await this.recordUsage(saved.id, n.coverImage?.id ?? null);
    return this.get(saved.id);
  }

  async update(id: number, input: NewsletterInput) {
    this.mustBeDraft(await this.find(id));
    const coverImageId = input.coverImageId ?? null;
    if (coverImageId !== null) {
      const image = await this.media.findOneBy({ id: coverImageId, deletedAt: IsNull() });
      if (!image?.mimeType.startsWith('image/')) throw new BadRequestException('Choose an available image.');
    }
    // "draft" is checked again in the same statement, in case someone pressed Send meanwhile.
    const { affected } = await this.newsletters.update(
      { id, status: 'draft' },
      {
        subject: requireSubject(input.subject),
        preheader: input.preheader?.trim() ?? '',
        content: sanitizeRichText(input.content),
        coverImage: coverImageId === null ? null : { id: coverImageId },
      },
    );
    if (!affected) throw new ConflictException('This newsletter has already been sent, so it can no longer be changed.');
    await this.recordUsage(id, coverImageId);
    return this.get(id);
  }

  async remove(id: number): Promise<string> {
    const n = await this.find(id);
    const { affected } = await this.newsletters.delete({ id, status: 'draft' });
    if (!affected) throw new ConflictException('Only drafts can be deleted: sent newsletters are kept as a record.');
    await this.mediaUsage.delete({ entityType: 'newsletter', entityId: String(id) });
    return n.subject;
  }

  async preview(id: number) {
    const { html } = await this.compose(await this.find(id));
    return { html: html.replaceAll(UNSUBSCRIBE_PLACEHOLDER, '#') };
  }

  // Sending

  /** One copy to one address, to see how it looks in a real inbox. Its unsubscribe link does nothing. */
  async sendTest(id: number, to: string, userId: number) {
    const n = await this.find(id);
    this.mustHaveContent(n);
    const { html, text, images } = await this.compose(n, true);
    const link = `${siteOrigin()}/newsletter/unsubscribe`;
    return this.messaging.email(to.trim(), `[Test] ${n.subject}`, text.replaceAll(UNSUBSCRIBE_PLACEHOLDER, link), {
      purpose: 'newsletter',
      sentById: userId,
      html: html.replaceAll(UNSUBSCRIBE_PLACEHOLDER, link),
      images,
      loggedText: `Test copy of the newsletter "${n.subject}".`,
    });
  }

  async send(id: number, userId: number) {
    const n = await this.find(id);
    this.mustBeDraft(n);
    this.mustHaveContent(n);
    await this.mustHaveEmail();
    await this.dataSource.transaction(async (tx) => {
      // Of two people pressing Send at once, only one gets past this line.
      const claimed = await tx.update(Newsletter, { id, status: 'draft' }, { status: 'sending', startedAt: new Date(), sentBy: { id: userId } });
      if (!claimed.affected) throw new ConflictException('This newsletter is already being sent.');
      await tx.query(
        "INSERT INTO `newsletter_recipients` (`newsletter_id`, `subscriber_id`) SELECT ?, `id` FROM `newsletter_subscribers` WHERE `status` = 'subscribed'",
        [id],
      );
      if (!(await tx.countBy(NewsletterRecipient, { newsletter: { id } })))
        throw new BadRequestException('Nobody has subscribed yet, so there is no one to send this to.');
    });
    this.start(id);
    return this.get(id);
  }

  async pause(id: number) {
    await this.find(id);
    const { affected } = await this.newsletters.update({ id, status: 'sending' }, { status: 'paused', pauseReason: 'Paused by staff.' });
    if (!affected) throw new ConflictException('This newsletter is not being sent at the moment.');
    return this.get(id);
  }

  /** Carries on after a pause, or tries the failed addresses again once everything else has gone out. */
  async resume(id: number) {
    const n = await this.find(id);
    await this.mustHaveEmail();
    if (n.status === 'sent') {
      const retried = await this.recipients.update({ newsletter: { id }, status: 'failed' }, { status: 'pending', error: null });
      if (!retried.affected) throw new BadRequestException('There are no failed emails to try again.');
    }
    const { affected } = await this.newsletters.update({ id, status: In(['paused', 'sent']) }, { status: 'sending', pauseReason: null });
    if (!affected) throw new ConflictException('This newsletter is not paused.');
    this.start(id);
    return this.get(id);
  }

  /** Picks up newsletters whose sending was cut off by a restart. */
  @Cron(CronExpression.EVERY_MINUTE)
  async carryOn(): Promise<void> {
    const sending = await this.newsletters.find({ where: { status: 'sending' }, select: { id: true } });
    for (const { id } of sending) {
      // It may or may not have arrived. Staff can choose to try again; the site does not risk sending twice.
      await this.recipients.update(
        { newsletter: { id }, status: 'sending', attemptedAt: LessThan(new Date(Date.now() - STUCK_MS)) },
        { status: 'failed', error: 'Interrupted while sending: it may have arrived.' },
      );
      this.start(id);
    }
  }

  private start(id: number) {
    void this.run(id).catch((err: Error) => this.logger.error(`Newsletter ${id} stopped`, err.stack));
  }

  /** Sends everything still waiting. Exposed for tests; normal callers use send(). */
  async run(id: number): Promise<void> {
    if (this.running.has(id)) return;
    this.running.add(id);
    let mailer: BulkMailer | null = null;
    try {
      const n = await this.find(id);
      if (n.status !== 'sending') return;
      if (!(await this.messaging.emailIsReady())) {
        await this.stop(id, 'Email is not set up: add the mail server details under SMS & email, then resume.');
        return;
      }
      const email = await this.compose(n, true);
      mailer = await this.messaging.bulkMailer(PARALLEL);
      const m = mailer;
      await Promise.all(Array.from({ length: PARALLEL }, () => this.worker(id, n.subject, email, m)));

      const left = await this.recipients.countBy({ newsletter: { id }, status: In(['pending', 'sending']) });
      if (!left) await this.newsletters.update({ id, status: 'sending' }, { status: 'sent', sentAt: n.sentAt ?? new Date() });
    } finally {
      mailer?.close();
      this.running.delete(id);
    }
  }

  private async worker(id: number, subject: string, email: { html: string; text: string; images: InlineImage[] }, mailer: BulkMailer) {
    // Checked before every email, so Pause works at once.
    while (await this.newsletters.existsBy({ id, status: 'sending' })) {
      const next = await this.recipients.findOne({
        where: { newsletter: { id }, status: 'pending' },
        relations: { subscriber: true },
        order: { id: 'ASC' },
      });
      if (!next) return;
      const claimed = await this.recipients.update({ id: next.id, status: 'pending' }, { status: 'sending', attemptedAt: new Date() });
      if (!claimed.affected) continue;

      const person = next.subscriber;
      if (person?.status !== 'subscribed') {
        await this.recipients.update(next.id, { status: 'skipped' });
        continue;
      }
      const page = unsubscribePage(person.token);
      const r = await mailer.send(
        person.email,
        subject,
        email.text.replaceAll(UNSUBSCRIBE_PLACEHOLDER, page),
        email.html.replaceAll(UNSUBSCRIBE_PLACEHOLDER, page),
        {
          // The "Unsubscribe" button Gmail, Outlook and Apple Mail show next to the sender (RFC 8058).
          'List-Unsubscribe': `<${siteOrigin()}/api/v1/public/newsletter/one-click?t=${person.token}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
        email.images,
      );
      if (r.serverProblem) {
        // Nothing wrong with this address: keep it waiting and stop, instead of failing everyone after it.
        await this.recipients.update(next.id, { status: 'pending' });
        await this.stop(id, r.error ?? 'The mail server stopped accepting emails.');
        return;
      }
      await this.recipients.update(next.id, r.ok ? { status: 'sent', error: null } : { status: 'failed', error: r.error?.slice(0, 500) ?? null });
    }
  }

  private async stop(id: number, reason: string) {
    await this.newsletters.update({ id, status: 'sending' }, { status: 'paused', pauseReason: reason.slice(0, 500) });
  }

  // Helpers

  private async find(id: number): Promise<Newsletter> {
    const n = await this.newsletters.findOne({ where: { id }, relations: { coverImage: { variants: true }, sentBy: true } });
    if (!n) throw new NotFoundException('Newsletter not found.');
    return n;
  }

  private mustBeDraft(n: Newsletter) {
    if (n.status !== 'draft') throw new ConflictException('This newsletter has already been sent, so it can no longer be changed.');
  }

  private mustHaveContent(n: Newsletter) {
    if (!htmlToText(n.content)) throw new BadRequestException('Write the newsletter before sending it.');
  }

  private async mustHaveEmail() {
    if (!(await this.messaging.emailIsReady()))
      throw new BadRequestException('Email is not set up yet: add the mail server details under SMS & email.');
  }

  private async progress(ids: number[]) {
    const out = new Map<number, Record<RecipientStatus, number> & { total: number }>();
    for (const id of ids) out.set(id, { total: 0, pending: 0, sending: 0, sent: 0, failed: 0, skipped: 0 });
    if (!ids.length) return out;
    const rows = await this.recipients
      .createQueryBuilder('r')
      .select('r.newsletter', 'id')
      .addSelect('r.status', 'status')
      .addSelect('COUNT(*)', 'n')
      .where('r.newsletter IN (:...ids)', { ids })
      .groupBy('r.newsletter')
      .addGroupBy('r.status')
      .getRawMany<{ id: number; status: RecipientStatus; n: string }>();
    for (const r of rows) {
      const p = out.get(Number(r.id))!;
      p[r.status] = Number(r.n);
      p.total += Number(r.n);
    }
    return out;
  }

  private published(q: { ids?: number[]; take?: number }) {
    return this.posts.find({
      where: { status: BlogPostStatus.Published, publishedAt: LessThanOrEqual(new Date()), ...(q.ids ? { id: In(q.ids) } : {}) },
      relations: { coverImage: true },
      order: { publishedAt: 'DESC' },
      take: q.take,
    });
  }

  /**
   * The picture for inside the email. Linked pictures stay blank when the website cannot be reached from the
   * internet (a computer used for testing), and in mail programs that block pictures from websites.
   */
  private async embeddedCover(m: Media): Promise<InlineImage | null> {
    try {
      const file = await readFile(resolve(this.mediaService.storage.publicRoot, m.storageKey));
      return await coverForEmail(file, m.mimeType);
    } catch (err) {
      this.logger.warn(`Newsletter picture ${m.id} is linked instead of embedded: ${(err as Error).message}`);
      return null;
    }
  }

  /** `embed`: for a real email. The preview in the admin links to the picture instead. */
  private async compose(n: Newsletter, embed = false) {
    const siteUrl = siteOrigin();
    const rows = await this.settings.findBy({ key: In(['institution.name', 'contact.address', 'theme.colors']) });
    const value = (key: string) => rows.find((r) => r.key === key)?.value;
    const str = (key: string) => (typeof value(key) === 'string' ? (value(key) as string) : '');
    const brand: EmailBrand = {
      institution: str('institution.name'),
      address: str('contact.address'),
      siteUrl,
      colors: { ...DEFAULT_COLORS, ...((value('theme.colors') as Partial<EmailBrand['colors']> | null) ?? {}) },
    };
    const image = n.coverImage ? this.mediaService.view(n.coverImage) : null;
    const embedded = embed && n.coverImage ? await this.embeddedCover(n.coverImage) : null;
    const content: NewsletterContent = {
      id: n.id,
      subject: n.subject,
      preheader: n.preheader,
      content: n.content,
      cover: image ? { url: embedded ? `cid:${embedded.cid}` : siteUrl + coverUrl(image), alt: image.altText ?? '' } : null,
    };
    return { html: newsletterHtml(content, brand), text: newsletterText(content, brand), images: embedded ? [embedded] : [] };
  }

  /** So the media library warns before someone deletes a picture a newsletter uses. */
  private async recordUsage(id: number, mediaId: number | null) {
    await this.mediaUsage.delete({ entityType: 'newsletter', entityId: String(id) });
    if (mediaId !== null)
      await this.mediaUsage.save(
        this.mediaUsage.create({ media: { id: mediaId }, entityType: 'newsletter', entityId: String(id), fieldPath: 'coverImage' }),
      );
  }
}

/** 1200px wide (sharp on phones at the email's 600px) as JPEG, which every mail program shows. Small GIFs keep moving. */
export async function coverForEmail(file: Buffer, mimeType: string): Promise<InlineImage> {
  const cid = 'cover@newsletter';
  if (mimeType === 'image/gif' && file.length <= MAX_COVER_BYTES) return { cid, filename: 'cover.gif', contentType: mimeType, content: file };
  const content = await sharp(file)
    .rotate()
    .resize({ width: 1200, withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 78, mozjpeg: true })
    .toBuffer();
  return { cid, filename: 'cover.jpg', contentType: 'image/jpeg', content };
}

/** The original when it is small and every mail program can show it, else the version closest to 1200px wide. */
export function coverUrl(m: MediaView): string {
  if (/^image\/(jpeg|png|gif)$/.test(m.mimeType) && m.sizeBytes <= MAX_COVER_BYTES) return m.url;
  const best = [...m.srcset].sort((a, b) => Math.abs(a.width - 1200) - Math.abs(b.width - 1200))[0];
  return best?.url ?? m.url;
}

function requireSubject(subject: string): string {
  const s = subject.replace(/\s+/g, ' ').trim();
  if (!s) throw new BadRequestException('Enter a subject.');
  return s;
}

const shorten = (s: string, max: number, dots = false) =>
  s.length <= max ? s : dots ? `${s.slice(0, max).replace(/\s+\S*$/, '')}…` : s.slice(0, max);
