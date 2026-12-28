import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BlogPost } from '../blog/entities/blog-post.entity.js';
import { CmsModule } from '../cms/cms.module.js';
import { MediaUsage } from '../cms/entities/media-usage.entity.js';
import { Media } from '../cms/entities/media.entity.js';
import { SiteSetting } from '../cms/entities/site-setting.entity.js';
import { MessagingModule } from '../messaging/messaging.module.js';
import { AdminNewsletterController, PublicNewsletterController } from './newsletter.controller.js';
import { Newsletter, NewsletterRecipient, NewsletterSubscriber } from './newsletter.entities.js';
import { NewslettersService } from './newsletters.service.js';
import { SubscribersService } from './subscribers.service.js';

/** Newsletter: sign-up in the website footer, and writing and sending in the admin. */
@Module({
  imports: [
    TypeOrmModule.forFeature([Newsletter, NewsletterRecipient, NewsletterSubscriber, BlogPost, Media, MediaUsage, SiteSetting]),
    CmsModule,
    MessagingModule,
  ],
  controllers: [PublicNewsletterController, AdminNewsletterController],
  providers: [NewslettersService, SubscribersService],
})
export class NewsletterModule {}
