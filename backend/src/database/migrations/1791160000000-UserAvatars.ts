import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Profile pictures for staff and applicants (stored privately, served only to signed-in users allowed to see them). */
export class UserAvatars1791160000000 implements MigrationInterface {
  name = 'UserAvatars1791160000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(
      'ALTER TABLE `users` ADD `avatar_key` varchar(120) NULL, ADD `avatar_updated_at` datetime NULL',
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `users` DROP COLUMN `avatar_updated_at`, DROP COLUMN `avatar_key`');
  }
}
