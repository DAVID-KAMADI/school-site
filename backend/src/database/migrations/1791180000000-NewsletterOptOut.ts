import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Unsubscribing from the website: when each address was last sent its link, and the wording of the footer link. */
export class NewsletterOptOut1791180000000 implements MigrationInterface {
  name = 'NewsletterOptOut1791180000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(
      'ALTER TABLE `newsletter_subscribers` ADD `leave_sent_at` datetime NULL AFTER `confirm_sends`, ADD `leave_sends` tinyint UNSIGNED NOT NULL DEFAULT 0 AFTER `leave_sent_at`',
    );
    await q.query(
      "INSERT IGNORE INTO `text_strings` (`key`, `locale`, `value`, `description`) VALUES ('newsletter.unsubscribe_link', 'en', 'Unsubscribe', 'Newsletter sign-up in the footer: link to the unsubscribe page')",
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query("DELETE FROM `text_strings` WHERE `key` = 'newsletter.unsubscribe_link'");
    await q.query('ALTER TABLE `newsletter_subscribers` DROP COLUMN `leave_sends`, DROP COLUMN `leave_sent_at`');
  }
}
