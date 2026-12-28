import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { Analytics } from '../core/analytics';
import { errorMessage } from '../core/api-url.interceptor';
import { AuthStore } from '../core/auth';
import { SiteStore } from '../core/site';
import { CmsLink } from '../shared/cms-link';

/**
 * Newsletter sign-up at the bottom of the footer. Wording: Interface text → newsletter.*; switched on and off
 * in Site settings → Newsletter. The person then confirms from an email (see newsletter-page.ts).
 */
@Component({
  selector: 'app-newsletter-signup',
  imports: [CmsLink, RouterLink],
  template: `
    @if (enabled()) {
      <section class="newsletter" aria-labelledby="newsletter-title">
        <div class="newsletter__text">
          <h2 id="newsletter-title">{{ site.t('newsletter.title', 'Get our newsletter') }}</h2>
          <p>{{ site.t('newsletter.intro', 'News, events and intake dates from {institution_name}, sent to your inbox.') }}</p>
        </div>
        <div class="newsletter__form">
          @if (!done()) {
            <form novalidate (submit)="subscribe($event, email.value, website.value)">
              <label class="visually-hidden" for="newsletter-email">{{ site.t('newsletter.email_label', 'Email address') }}</label>
              <input
                #email
                id="newsletter-email"
                type="email"
                name="email"
                autocomplete="email"
                maxlength="191"
                required
                [placeholder]="site.t('newsletter.email_label', 'Email address')"
                [attr.aria-invalid]="error() ? true : null"
                aria-describedby="newsletter-message"
              />
              <!-- Hidden from people: only spam programs fill it in. -->
              <input #website class="newsletter__trap" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true" />
              <button class="btn btn--accent" type="submit" [disabled]="busy()">{{ site.t('newsletter.button', 'Subscribe') }}</button>
            </form>
          }
          <p id="newsletter-message" class="newsletter__message" [class.newsletter__message--error]="error()" role="status">
            @if (error()) {
              {{ error() }}
            } @else if (done()) {
              {{ site.t('newsletter.success', 'Almost done. Open the email we just sent you and confirm your subscription. If you are already subscribed, there is nothing more to do.') }}
            }
          </p>
          @if (!done()) {
            <p class="newsletter__privacy">
              {{ site.t('newsletter.privacy', 'We use your email only to send the newsletter. You can unsubscribe at any time.') }}
              <app-cms-link [link]="{ label: privacy().label, href: privacy().href }" />
              <span aria-hidden="true"> · </span>
              <a routerLink="/newsletter/unsubscribe">{{ site.t('newsletter.unsubscribe_link', 'Unsubscribe') }}</a>
            </p>
          }
        </div>
      </section>
    }
  `,
  styles: `
    .newsletter { display: grid; gap: 1.25rem 3rem; align-items: center; padding-block: 2rem; border-top: 1px solid rgb(255 255 255 / 0.15); }
    @media (min-width: 860px) { .newsletter { grid-template-columns: 1fr 1.1fr; } }
    h2 { color: #fff; font-size: 1.3rem; margin: 0 0 0.3rem; }
    p { margin: 0; }
    .newsletter__form { min-width: 0; }
    form { position: relative; display: flex; flex-wrap: wrap; gap: 0.6rem; }
    #newsletter-email { flex: 1 1 14rem; min-width: 0; min-height: 2.9rem; padding: 0.6rem 0.9rem; border: 1px solid transparent; border-radius: var(--radius-sm); background: #fff; color: #1d2027; font: inherit; }
    #newsletter-email::placeholder { color: #667085; }
    #newsletter-email[aria-invalid] { border-color: #f97066; box-shadow: 0 0 0 2px #f97066; }
    .newsletter__trap { position: absolute; left: -9999px; width: 1px; height: 1px; opacity: 0; }
    .btn:disabled { opacity: 0.6; cursor: not-allowed; }
    .newsletter__message { color: #fff; font-weight: 600; }
    .newsletter__message:not(:empty) { margin-top: 0.6rem; }
    .newsletter__message--error { color: #ffc9c4; }
    .newsletter__privacy { margin-top: 0.6rem; font-size: 0.85rem; }
    .newsletter__privacy ::ng-deep a { color: #fff; text-decoration: underline; }
  `,
})
export class NewsletterSignup {
  protected readonly site = inject(SiteStore);
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthStore);
  private readonly analytics = inject(Analytics);

  protected readonly busy = signal(false);
  protected readonly done = signal(false);
  protected readonly error = signal('');
  protected readonly enabled = computed(() => !!this.site.setting<{ enabled: boolean }>('newsletter.signup_form')?.enabled);
  protected readonly privacy = computed(() => {
    const link = this.site.menu('legal').find((l) => /privacy/i.test(l.href) || /privacy/i.test(l.label));
    return { label: link?.label ?? 'Privacy Policy', href: link?.href ?? '/privacy-policy' };
  });

  protected async subscribe(event: Event, email: string, website: string) {
    event.preventDefault();
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.auth.ensureCsrf();
      await firstValueFrom(this.http.post('/api/v1/public/newsletter/subscribe', { email: email.trim(), website }));
      this.done.set(true);
      this.analytics.track('newsletter_signup', 'newsletter');
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
