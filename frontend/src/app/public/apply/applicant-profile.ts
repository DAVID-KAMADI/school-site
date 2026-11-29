import { Component, inject, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth';
import { ProfileSettings } from '../../core/profile-settings';
import { SiteStore } from '../../core/site';

/** /apply/profile: an applicant's own details, picture, password and signed-in devices. */
@Component({
  selector: 'app-applicant-profile',
  imports: [RouterLink, ProfileSettings],
  styleUrl: './apply.scss',
  template: `
    <section class="apply-hero apply-hero--compact">
      <div class="container">
        <p class="hero__eyebrow">{{ site.t('apply.title', 'Apply for admission') }}</p>
        <h1>My profile</h1>
        <p class="apply-hero__text">Keep your contact details, picture and password up to date.</p>
      </div>
    </section>
    <section class="section">
      <div class="container">
        <a class="back" routerLink="/apply/application">← Back to my application</a>
        @if (ready()) {
          <app-profile-settings signedOutUrl="/apply" />
        }
      </div>
    </section>
  `,
  styles: `
    .back { display: inline-block; margin-bottom: 1.25rem; font-weight: 600; }
    app-profile-settings { margin-inline: auto; }
  `,
})
export class ApplicantProfile {
  protected readonly site = inject(SiteStore);
  private readonly auth = inject(AuthStore);
  private readonly router = inject(Router);
  protected readonly ready = signal(false);

  constructor() {
    inject(Title).setTitle(`My profile | ${this.site.institutionName()}`);
    void this.check();
  }

  private async check() {
    const me = this.auth.me() ?? (await this.auth.refresh());
    if (!me || !this.auth.can('applications.apply')) {
      await this.router.navigateByUrl('/apply');
      return;
    }
    this.ready.set(true);
  }
}
