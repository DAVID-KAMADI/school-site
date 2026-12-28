import { DatePipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Title } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';
import { errorMessage } from '../../core/api-url.interceptor';
import { AuthStore } from '../../core/auth';
import { AdminApi, type NewsletterStatus, type NewsletterSummary, type SubscriberCounts } from '../api';
import { SubscribersList } from './subscribers-list';

export const NEWSLETTER_STATUS: Record<NewsletterStatus, { label: string; badge: string }> = {
  draft: { label: 'Draft', badge: '' },
  sending: { label: 'Sending', badge: 'a-badge--changes' },
  paused: { label: 'Paused', badge: 'a-badge--review' },
  sent: { label: 'Sent', badge: 'a-badge--live' },
};

/** Admin → Newsletter: the newsletters, and the people who signed up in the website footer. */
@Component({
  selector: 'app-newsletter-home',
  imports: [DatePipe, FormsModule, RouterLink, SubscribersList],
  template: `
    <div class="a-toolbar a-toolbar--spread head">
      <div>
        <h1>Newsletter</h1>
        <p class="a-muted">Write newsletters and email them to everyone who signed up at the bottom of the website.</p>
      </div>
      <button class="a-btn a-btn--primary" type="button" (click)="openCreate()">+ New newsletter</button>
    </div>

    @if (error()) { <div class="a-alert a-alert--error" role="alert">{{ error() }}</div> }
    @if (emailReady() === false) {
      <div class="a-alert a-alert--warning">
        Email is not set up yet, so newsletters cannot be sent and the sign-up on the website does not work.
        @if (isSuperAdmin) { <a routerLink="/admin/messaging">Set up email</a> }
        @else { Ask a super administrator to add the details under System → SMS &amp; email. }
      </div>
    }

    <div class="tabs" role="tablist">
      <button type="button" role="tab" class="tab" [class.on]="tab() === 'newsletters'" [attr.aria-selected]="tab() === 'newsletters'" (click)="showNewsletters()">Newsletters</button>
      <button type="button" role="tab" class="tab" [class.on]="tab() === 'subscribers'" [attr.aria-selected]="tab() === 'subscribers'" (click)="tab.set('subscribers')">
        Subscribers @if (counts(); as c) { ({{ c.subscribed }}) }
      </button>
    </div>

    @if (tab() === 'subscribers') {
      <app-subscribers-list (countsChange)="counts.set($event)" />
    } @else {
      <div class="a-table-wrap">
        <table class="a-table">
          <thead><tr><th>Newsletter</th><th>Status</th><th>Emails</th><th>Date</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
          <tbody>
            @for (n of items(); track n.id) {
              <tr>
                <td><a class="subject" [routerLink]="['/admin/newsletters', n.id]">{{ n.subject }}</a></td>
                <td><span class="a-badge {{ status[n.status].badge }}">{{ status[n.status].label }}</span></td>
                <td>
                  @if (n.status === 'draft') { <span class="a-muted">Not sent</span> }
                  @else {
                    {{ n.progress.sent }} of {{ n.progress.total }} sent
                    @if (n.progress.failed) { <div class="a-small a-muted">{{ n.progress.failed }} failed</div> }
                  }
                </td>
                <td class="a-small a-muted">
                  @if (n.sentAt) { Sent {{ n.sentAt | date: 'd MMM y, HH:mm' }}@if (n.sentBy) { by {{ n.sentBy }} } }
                  @else { Changed {{ n.updatedAt | date: 'd MMM y, HH:mm' }} }
                </td>
                <td class="actions"><a class="a-btn a-btn--sm" [routerLink]="['/admin/newsletters', n.id]">{{ n.status === 'draft' ? 'Edit' : 'Open' }}</a></td>
              </tr>
            } @empty {
              <tr><td colspan="5" class="a-empty">{{ loading() ? 'Loading…' : 'No newsletters yet. Create one to get started.' }}</td></tr>
            }
          </tbody>
        </table>
      </div>
    }

    @if (creating()) {
      <div class="a-modal-backdrop" (click)="creating.set(false)">
        <form class="a-modal a-stack" role="dialog" aria-modal="true" aria-labelledby="new-newsletter" (click)="$event.stopPropagation()" (ngSubmit)="create()">
          <h2 id="new-newsletter">New newsletter</h2>
          <label class="a-field">
            <span>Email subject</span>
            <input class="a-input" name="subject" required maxlength="200" [(ngModel)]="subject" placeholder="e.g. News from campus: January" autofocus />
          </label>
          @if (sources().length) {
            <fieldset class="sources">
              <legend class="a-label">Fill it in from blog posts (optional)</legend>
              @for (p of sources(); track p.id) {
                <label class="a-check">
                  <input type="checkbox" [checked]="chosen().has(p.id)" (change)="toggle(p.id)" />
                  <span>{{ p.title }} <span class="a-small a-muted">{{ p.publishedAt | date: 'd MMM y' }}</span></span>
                </label>
              }
            </fieldset>
            <span class="a-help">Each chosen post is added with its title, introduction and a “Read more” link. You can change everything before sending.</span>
          }
          @if (createError()) { <div class="a-alert a-alert--error" role="alert">{{ createError() }}</div> }
          <div class="a-toolbar">
            <button class="a-btn a-btn--primary" type="submit" [disabled]="!subject.trim() || busy()">Create draft</button>
            <button class="a-btn" type="button" (click)="creating.set(false)">Cancel</button>
          </div>
        </form>
      </div>
    }
  `,
  styles: `
    .head h1 { margin: 0; }
    .head p { margin: 0.35rem 0 0; }
    .a-alert { margin-top: 1rem; }
    .tabs { display: flex; flex-wrap: wrap; gap: 0.25rem; margin: 1rem 0 0.75rem; border-bottom: 1px solid var(--a-line); }
    .tab { background: none; border: 0; border-bottom: 3px solid transparent; padding: 0.6rem 0.9rem; font: inherit; font-weight: 600; color: var(--a-muted); cursor: pointer; }
    .tab.on { color: var(--a-primary); border-bottom-color: var(--a-primary); }
    .subject { font-weight: 650; }
    .actions { text-align: right; white-space: nowrap; }
    .sources { display: grid; gap: 0.5rem; max-height: 16rem; overflow: auto; margin: 0; padding: 0.75rem; border: 1px solid var(--a-line); border-radius: var(--a-radius-sm); }
    .sources .a-check { align-items: flex-start; }
    .sources input { flex: none; margin-top: 0.2rem; }
  `,
})
export class NewsletterHome {
  private readonly api = inject(AdminApi);
  private readonly router = inject(Router);
  protected readonly isSuperAdmin = !!inject(AuthStore).user()?.roles.includes('super_admin');
  protected readonly status = NEWSLETTER_STATUS;

  protected readonly tab = signal<'newsletters' | 'subscribers'>('newsletters');
  protected readonly items = signal<NewsletterSummary[]>([]);
  protected readonly counts = signal<SubscriberCounts | null>(null);
  protected readonly emailReady = signal<boolean | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly creating = signal(false);
  protected readonly createError = signal('');
  protected readonly busy = signal(false);
  protected readonly sources = signal<{ id: number; title: string; publishedAt: string }[]>([]);
  protected readonly chosen = signal<Set<number>>(new Set());
  protected subject = '';

  constructor() {
    inject(Title).setTitle('Newsletter | Admin');
    void this.load();
  }

  private async load() {
    this.loading.set(true);
    try {
      const r = await this.api.newsletters();
      this.items.set(r.items);
      this.counts.set(r.subscribers);
      this.emailReady.set(r.emailReady);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }

  protected showNewsletters() {
    this.tab.set('newsletters');
    void this.load();
  }

  protected openCreate() {
    this.subject = '';
    this.chosen.set(new Set());
    this.createError.set('');
    this.creating.set(true);
    void this.api.newsletterSources().then((s) => this.sources.set(s)).catch(() => undefined);
  }

  protected toggle(id: number) {
    const next = new Set(this.chosen());
    if (!next.delete(id)) next.add(id);
    this.chosen.set(next);
  }

  protected async create() {
    this.busy.set(true);
    this.createError.set('');
    try {
      const n = await this.api.createNewsletter({ subject: this.subject.trim(), postIds: [...this.chosen()] });
      await this.router.navigate(['/admin/newsletters', n.id]);
    } catch (err) {
      this.createError.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
