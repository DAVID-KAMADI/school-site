import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Wording of the sign-up in the footer (editable under Interface text, and translatable). */
const TEXT: [string, string, string][] = [
  ['newsletter.title', 'Get our newsletter', 'Newsletter sign-up in the footer: heading'],
  [
    'newsletter.intro',
    'News, events and intake dates from {institution_name}, sent to your inbox.',
    'Newsletter sign-up in the footer: text under the heading',
  ],
  ['newsletter.email_label', 'Email address', 'Newsletter sign-up in the footer: the email box'],
  ['newsletter.button', 'Subscribe', 'Newsletter sign-up in the footer: button'],
  [
    'newsletter.privacy',
    'We use your email only to send the newsletter. You can unsubscribe at any time.',
    'Newsletter sign-up in the footer: small print, followed by a link to the Privacy Policy',
  ],
  [
    'newsletter.success',
    'Almost done. Open the email we just sent you and confirm your subscription. If you are already subscribed, there is nothing more to do.',
    'Newsletter sign-up in the footer: shown after subscribing',
  ],
];

const PERMISSIONS = [
  ['newsletters.edit', 'Write newsletters and see the subscribers', 46],
  ['newsletters.send', 'Send newsletters and remove subscribers', 47],
] as const;

/** Newsletter: subscribers from the website footer, the newsletters, and who each one was sent to. */
export class Newsletter1791170000000 implements MigrationInterface {
  name = 'Newsletter1791170000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(
      `CREATE TABLE \`newsletter_subscribers\` (
        \`id\` int UNSIGNED NOT NULL AUTO_INCREMENT,
        \`email\` varchar(191) NOT NULL,
        \`status\` enum ('pending', 'subscribed', 'unsubscribed') NOT NULL DEFAULT 'pending',
        \`token\` char(43) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        \`confirm_sent_at\` datetime NULL,
        \`confirm_sends\` tinyint UNSIGNED NOT NULL DEFAULT 0,
        \`confirmed_at\` datetime NULL,
        \`unsubscribed_at\` datetime NULL,
        \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`id\`),
        UNIQUE INDEX \`UQ_newsletter_subscribers_email\` (\`email\`),
        UNIQUE INDEX \`UQ_newsletter_subscribers_token\` (\`token\`),
        INDEX \`IDX_newsletter_subscribers_status\` (\`status\`, \`created_at\`)
      ) ENGINE=InnoDB`,
    );
    await q.query(
      `CREATE TABLE \`newsletters\` (
        \`id\` int UNSIGNED NOT NULL AUTO_INCREMENT,
        \`subject\` varchar(200) NOT NULL,
        \`preheader\` varchar(200) NOT NULL DEFAULT '',
        \`content\` longtext NOT NULL,
        \`status\` enum ('draft', 'sending', 'paused', 'sent') NOT NULL DEFAULT 'draft',
        \`pause_reason\` varchar(500) NULL,
        \`cover_image_id\` int UNSIGNED NULL,
        \`created_by_id\` int UNSIGNED NULL,
        \`sent_by_id\` int UNSIGNED NULL,
        \`started_at\` datetime NULL,
        \`sent_at\` datetime NULL,
        \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`id\`),
        INDEX \`IDX_newsletters_status\` (\`status\`),
        CONSTRAINT \`FK_newsletters_cover\` FOREIGN KEY (\`cover_image_id\`) REFERENCES \`media\`(\`id\`) ON DELETE SET NULL ON UPDATE NO ACTION,
        CONSTRAINT \`FK_newsletters_created_by\` FOREIGN KEY (\`created_by_id\`) REFERENCES \`users\`(\`id\`) ON DELETE SET NULL ON UPDATE NO ACTION,
        CONSTRAINT \`FK_newsletters_sent_by\` FOREIGN KEY (\`sent_by_id\`) REFERENCES \`users\`(\`id\`) ON DELETE SET NULL ON UPDATE NO ACTION
      ) ENGINE=InnoDB`,
    );
    await q.query(
      `CREATE TABLE \`newsletter_recipients\` (
        \`id\` bigint UNSIGNED NOT NULL AUTO_INCREMENT,
        \`newsletter_id\` int UNSIGNED NOT NULL,
        \`subscriber_id\` int UNSIGNED NULL,
        \`status\` enum ('pending', 'sending', 'sent', 'failed', 'skipped') NOT NULL DEFAULT 'pending',
        \`error\` varchar(500) NULL,
        \`attempted_at\` datetime NULL,
        PRIMARY KEY (\`id\`),
        UNIQUE INDEX \`UQ_newsletter_recipients_once\` (\`newsletter_id\`, \`subscriber_id\`),
        INDEX \`IDX_newsletter_recipients_status\` (\`newsletter_id\`, \`status\`),
        CONSTRAINT \`FK_newsletter_recipients_newsletter\` FOREIGN KEY (\`newsletter_id\`) REFERENCES \`newsletters\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT \`FK_newsletter_recipients_subscriber\` FOREIGN KEY (\`subscriber_id\`) REFERENCES \`newsletter_subscribers\`(\`id\`) ON DELETE SET NULL ON UPDATE NO ACTION
      ) ENGINE=InnoDB`,
    );

    for (const [key, value, description] of TEXT)
      await q.query(
        "INSERT IGNORE INTO `text_strings` (`key`, `locale`, `value`, `description`) VALUES (?, 'en', ?, ?)",
        [key, value, description],
      );
    await q.query(
      'INSERT IGNORE INTO `site_settings` (`key`, `value`, `group_name`, `description`) VALUES (?, ?, ?, ?)',
      [
        'newsletter.signup_form',
        JSON.stringify({ enabled: true }),
        'newsletter',
        'The newsletter sign-up at the bottom of every page. Its wording is under Interface text.',
      ],
    );

    for (const [key, description, order] of PERMISSIONS)
      await q.query(
        "INSERT INTO `permissions` (`key`, `description`, `module`, `sort_order`) VALUES (?, ?, 'Newsletter', ?)",
        [key, description, order],
      );
    await q.query(
      "INSERT IGNORE INTO `role_permissions` (`role_id`, `permission_id`) SELECT r.id, p.id FROM `roles` r JOIN `permissions` p ON p.`key` IN ('newsletters.edit', 'newsletters.send') WHERE r.`key` = 'super_admin'",
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(
      "DELETE rp FROM `role_permissions` rp JOIN `permissions` p ON p.id = rp.permission_id WHERE p.`key` IN ('newsletters.edit', 'newsletters.send')",
    );
    await q.query("DELETE FROM `permissions` WHERE `key` IN ('newsletters.edit', 'newsletters.send')");
    await q.query("DELETE FROM `site_settings` WHERE `key` = 'newsletter.signup_form'");
    await q.query('DELETE FROM `text_strings` WHERE `key` IN (?)', [TEXT.map(([key]) => key)]);
    await q.query("DELETE FROM `media_usage` WHERE `entity_type` = 'newsletter'");
    await q.query('DROP TABLE `newsletter_recipients`');
    await q.query('DROP TABLE `newsletters`');
    await q.query('DROP TABLE `newsletter_subscribers`');
  }
}
