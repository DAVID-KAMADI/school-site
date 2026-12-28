import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  type Relation,
} from 'typeorm';
import { Media } from '../cms/entities/media.entity.js';
import { User } from '../identity/entities/user.entity.js';

/** pending: asked to subscribe but has not opened the confirmation link yet, so gets no newsletters. */
export type SubscriberStatus = 'pending' | 'subscribed' | 'unsubscribed';

/** Someone who signed up in the website footer. */
@Entity('newsletter_subscribers')
@Index('IDX_newsletter_subscribers_status', ['status', 'createdAt'])
export class NewsletterSubscriber {
  @PrimaryGeneratedColumn({ unsigned: true })
  id: number;

  @Index('UQ_newsletter_subscribers_email', { unique: true })
  @Column({ length: 191 })
  email: string;

  @Column({ type: 'enum', enum: ['pending', 'subscribed', 'unsubscribed'], default: 'pending' })
  status: SubscriberStatus;

  /**
   * Random, in the person's confirm and unsubscribe links. Kept as it is (not hashed) because every
   * newsletter needs it again; all it can do is confirm or end this one subscription.
   */
  @Index('UQ_newsletter_subscribers_token', { unique: true })
  @Column({ type: 'char', length: 43, charset: 'ascii', collation: 'ascii_bin' })
  token: string;

  @Column({ type: 'datetime', nullable: true })
  confirmSentAt: Date | null;

  /** Confirmation emails sent in the last day, so nobody can flood someone's inbox. */
  @Column({ type: 'tinyint', unsigned: true, default: 0 })
  confirmSends: number;

  /** The same two, for unsubscribe links asked for on the website. */
  @Column({ type: 'datetime', nullable: true })
  leaveSentAt: Date | null;

  @Column({ type: 'tinyint', unsigned: true, default: 0 })
  leaveSends: number;

  /** When they agreed to receive the newsletter. */
  @Column({ type: 'datetime', nullable: true })
  confirmedAt: Date | null;

  @Column({ type: 'datetime', nullable: true })
  unsubscribedAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;
}

/** paused: stopped by staff, or because the mail server refused to go on (see pauseReason). */
export type NewsletterStatus = 'draft' | 'sending' | 'paused' | 'sent';

@Entity('newsletters')
@Index('IDX_newsletters_status', ['status'])
export class Newsletter {
  @PrimaryGeneratedColumn({ unsigned: true })
  id: number;

  @Column({ length: 200 })
  subject: string;

  /** The line inboxes show after the subject. */
  @Column({ type: 'varchar', length: 200, default: '' })
  preheader: string;

  @Column({ type: 'longtext' })
  content: string;

  @Column({ type: 'enum', enum: ['draft', 'sending', 'paused', 'sent'], default: 'draft' })
  status: NewsletterStatus;

  @Column({ type: 'varchar', length: 500, nullable: true })
  pauseReason: string | null;

  @ManyToOne(() => Media, { onDelete: 'SET NULL', nullable: true })
  coverImage: Relation<Media> | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  createdBy: Relation<User> | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  sentBy: Relation<User> | null;

  @Column({ type: 'datetime', nullable: true })
  startedAt: Date | null;

  @Column({ type: 'datetime', nullable: true })
  sentAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}

/** skipped: unsubscribed or removed after sending started. */
export type RecipientStatus = 'pending' | 'sending' | 'sent' | 'failed' | 'skipped';

/** One newsletter to one subscriber: the sending queue, then the record. */
@Entity('newsletter_recipients')
@Index('UQ_newsletter_recipients_once', ['newsletter', 'subscriber'], { unique: true })
@Index('IDX_newsletter_recipients_status', ['newsletter', 'status'])
export class NewsletterRecipient {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: string;

  @ManyToOne(() => Newsletter, { onDelete: 'CASCADE', nullable: false })
  newsletter: Relation<Newsletter>;

  @ManyToOne(() => NewsletterSubscriber, { onDelete: 'SET NULL', nullable: true })
  subscriber: Relation<NewsletterSubscriber> | null;

  @Column({ type: 'enum', enum: ['pending', 'sending', 'sent', 'failed', 'skipped'], default: 'pending' })
  status: RecipientStatus;

  @Column({ type: 'varchar', length: 500, nullable: true })
  error: string | null;

  @Column({ type: 'datetime', nullable: true })
  attemptedAt: Date | null;
}
