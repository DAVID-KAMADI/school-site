import { DatePipe } from '@angular/common';
import { Component, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { errorMessage } from '../../core/api-url.interceptor';
import { AuthStore } from '../../core/auth';
import { AdminApi, type SubscriberCounts, type SubscriberRow, type SubscriberStatus } from '../api';
import { toastChannel } from '../toast';

const FILTERS: { key: SubscriberStatus; label: string; empty: string }[] = [
  { key: 'subscribed', label: 'Subscribed', empty: 'Nobody has subscribed yet.' },
  { key: 'pending', label: 'Waiting for confirmation', empty: 'Nobody is waiting to confirm.' },
  { key: 'unsubscribed', label: 'Unsubscribed', empty: 'Nobody has unsubscribed.' },
];

/** The Subscribers tab of Admin → Newsletter. */
@Component({
  selector: 'app-subscribers-list',
  imports: [DatePipe, FormsModule],
  template: `
    <p class="a-muted a-small">Only people who confirmed from the email we send them get newsletters. Sign-ups not confirmed within 30 days are deleted.</p>
    <form class="a-toolbar filters" (ngSubmit)="load(1)">
      <select class="a-select" name="status" [(ngModel)]="status" (ngModelChange)="load(1)" aria-label="Show">
        @for (f of filters; track f.key) {
          <option [value]="f.key">{{ f.label }}@if (counts(); as c) { ({{ c[f.key] }}) }</option>
        }
      </select>
      <input class="a-input" name="search" [(ngModel)]="search" maxlength="100" placeholder="Search by email" aria-label="Search by email" />
      <button class="a-btn" type="submit">Search</button>
    </form>

    <div class="a-table-wrap">
      <table class="a-table">
        <thead><tr><th>Email</th><th>Signed up</th><th>{{ status === 'unsubscribed' ? 'Unsubscribed' : 'Confirmed' }}</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
        <tbody>
          @for (s of rows(); track s.id) {
            <tr>
              <td>{{ s.email }}</td>
              <td class="a-small a-muted">{{ s.createdAt | date: 'd MMM y' }}</td>
              <td class="a-small a-muted">{{ (s.status === 'unsubscribed' ? s.unsubscribedAt : s.confirmedAt) | date: 'd MMM y' }}</td>
              <td class="actions">
                @if (auth.can('newsletters.send')) {
                  <button class="a-btn a-btn--sm a-btn--danger" type="button" [disabled]="busy()" (click)="remove(s)">Delete</button>
                }
              </td>
            </tr>
          } @empty {
            <tr><td colspan="4" class="a-empty">{{ busy() ? 'Loading…' : searched() ? 'No matching email.' : emptyText() }}</td></tr>
          }
        </tbody>
      </table>
    </div>
    @if (pages() > 1) {
      <nav class="a-toolbar pager" aria-label="Pages">
        <button class="a-btn a-btn--sm" type="button" [disabled]="page() <= 1 || busy()" (click)="load(page() - 1)">Previous</button>
        <span class="a-muted">Page {{ page() }} of {{ pages() }}</span>
        <button class="a-btn a-btn--sm" type="button" [disabled]="page() >= pages() || busy()" (click)="load(page() + 1)">Next</button>
      </nav>
    }
  `,
  styles: `
    .filters { margin-bottom: 0.75rem; }
    .filters .a-select { width: auto; }
    .filters .a-input { width: 18rem; max-width: 100%; }
    .actions { text-align: right; }
    .pager { justify-content: center; margin-top: 0.85rem; }
  `,
})
export class SubscribersList {
  private readonly api = inject(AdminApi);
  protected readonly auth = inject(AuthStore);
  private readonly message = toastChannel();
  readonly countsChange = output<SubscriberCounts>();

  protected readonly filters = FILTERS;
  protected readonly rows = signal<SubscriberRow[]>([]);
  protected readonly counts = signal<SubscriberCounts | null>(null);
  protected readonly page = signal(1);
  protected readonly pages = signal(1);
  protected readonly busy = signal(false);
  protected readonly searched = signal(false);
  protected status: SubscriberStatus = 'subscribed';
  protected search = '';

  constructor() {
    void this.load(1);
  }

  protected emptyText() {
    return FILTERS.find((f) => f.key === this.status)!.empty;
  }

  protected async load(page: number) {
    this.busy.set(true);
    try {
      const r = await this.api.newsletterSubscribers({ status: this.status, search: this.search.trim(), page });
      this.rows.set(r.items);
      this.page.set(r.page);
      this.pages.set(r.pages);
      this.counts.set(r.counts);
      this.searched.set(!!this.search.trim());
      this.countsChange.emit(r.counts);
    } catch (err) {
      this.message.set({ kind: 'error', text: errorMessage(err) });
    } finally {
      this.busy.set(false);
    }
  }

  protected async remove(s: SubscriberRow) {
    if (!confirm(`Delete ${s.email} for good? They can sign up again themselves.`)) return;
    try {
      await this.api.deleteNewsletterSubscriber(s.id);
      this.message.set({ kind: 'success', text: 'Subscriber deleted.' });
    } catch (err) {
      this.message.set({ kind: 'error', text: errorMessage(err) });
    }
    await this.load(this.page());
  }
}
