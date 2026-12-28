import { DatePipe } from '@angular/common';
import { Component, computed, DestroyRef, HostListener, inject, input, signal, type OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, Title, type SafeHtml } from '@angular/platform-browser';
import { Router, RouterLink, type CanDeactivateFn } from '@angular/router';
import { errorMessage } from '../../core/api-url.interceptor';
import { AuthStore } from '../../core/auth';
import { AdminApi, type NewsletterDetail } from '../api';
import { MediaField } from '../fields/media-field';
import { RichTextEditor } from '../fields/rich-text-editor';
import { MediaCache } from '../media/media-cache';
import { toastChannel } from '../toast';
import { NEWSLETTER_STATUS } from './newsletter-home';

/** How often the progress is refreshed while a newsletter is going out. */
const REFRESH_MS = 3000;

export const newsletterUnsavedChangesGuard: CanDeactivateFn<NewsletterEditor> = (editor) => editor.canLeave();

/** Admin → Newsletter → one newsletter: write it, preview it, send a test, send it, then follow its progress. */
@Component({
  selector: 'app-newsletter-editor',
  imports: [DatePipe, FormsModule, MediaField, RichTextEditor, RouterLink],
  template: `
    <div class="a-toolbar a-toolbar--spread head">
      <div class="a-toolbar">
        <a class="a-btn a-btn--sm" routerLink="/admin/newsletters">← Newsletter</a>
        <h1>{{ subject || 'Newsletter' }}</h1>
        @if (item(); as n) { <span class="a-badge {{ status[n.status].badge }}">{{ status[n.status].label }}</span> }
      </div>
      @if (item(); as n) {
        <div class="a-toolbar">
          @if (n.status === 'draft') {
            <button class="a-btn" type="button" (click)="save()" [disabled]="busy() || !dirty()">Save draft</button>
            <button class="a-btn a-btn--danger" type="button" (click)="remove()" [disabled]="busy()">Delete</button>
          } @else {
            <button class="a-btn" type="button" (click)="copy()" [disabled]="busy()">Copy to a new draft</button>
          }
        </div>
      }
    </div>

    @if (item(); as n) {
      @if (localSite()) {
        <div class="a-alert a-alert--warning">
          This copy of the site runs at {{ n.siteUrl }}, so pictures and links in its emails only work on this computer. Send real newsletters from the live website.
        </div>
      }
      @if (n.status !== 'draft') {
        <section class="a-panel a-stack">
          <h2>Sending</h2>
          <div class="bar" role="progressbar" aria-label="Emails sent" [attr.aria-valuenow]="percent()" aria-valuemin="0" aria-valuemax="100"><span [style.width.%]="percent()"></span></div>
          <p>
            <strong>{{ n.progress.sent }}</strong> of {{ n.progress.total }} sent
            @if (waiting()) { · {{ waiting() }} waiting }
            @if (n.progress.failed) { · {{ n.progress.failed }} failed }
            @if (n.progress.skipped) { · {{ n.progress.skipped }} skipped (unsubscribed meanwhile) }
          </p>
          <p class="a-small a-muted">
            Started {{ n.startedAt | date: 'd MMMM y, HH:mm' }}@if (n.sentBy) { by {{ n.sentBy }}}@if (n.sentAt) {, finished {{ n.sentAt | date: 'd MMMM y, HH:mm' }}}.
            @if (n.status === 'sending') { You can leave this page: sending carries on. }
          </p>
          @if (n.status === 'paused') {
            <div class="a-alert a-alert--warning">Paused: {{ n.pauseReason }} Resuming carries on with the people still waiting.</div>
          }
          @if (auth.can('newsletters.send')) {
            <div class="a-toolbar">
              @if (n.status === 'sending') { <button class="a-btn" type="button" (click)="act('pause')" [disabled]="busy()">Pause</button> }
              @if (n.status === 'paused') { <button class="a-btn a-btn--primary" type="button" (click)="act('resume')" [disabled]="busy()">Resume</button> }
              @if (n.status === 'sent' && n.progress.failed) { <button class="a-btn" type="button" (click)="act('resume')" [disabled]="busy()">Try the failed ones again</button> }
            </div>
          }
          @if (n.failures.length) {
            <details>
              <summary>Emails that failed</summary>
              <ul class="a-small">
                @for (f of n.failures; track $index) { <li>{{ f.email }}: {{ f.error }}</li> }
              </ul>
              @if (n.progress.failed > n.failures.length) { <p class="a-small a-muted">Showing the first {{ n.failures.length }}.</p> }
            </details>
          }
        </section>
        <section class="a-panel">
          <h2>What was sent</h2>
          @if (preview(); as html) { <iframe class="preview" title="The newsletter" sandbox [srcdoc]="html"></iframe> }
        </section>
      } @else {
        <div class="editor">
          <div class="main-column a-stack">
            <section class="a-panel a-stack">
              <label class="a-field">
                <span>Email subject</span>
                <input class="a-input title-input" name="subject" required maxlength="200" [(ngModel)]="subject" (ngModelChange)="touch()" />
              </label>
              <label class="a-field">
                <span>Preview line (optional)</span>
                <input class="a-input" name="preheader" maxlength="200" [(ngModel)]="preheader" (ngModelChange)="touch()" />
                <span class="a-help">Most inboxes show this next to the subject.</span>
              </label>
            </section>
            <section class="a-panel content-panel">
              <h2>Newsletter</h2>
              <app-rich-text-editor [(value)]="content" label="Newsletter content" (valueChange)="touch()" />
            </section>
          </div>

          <aside class="side-column a-stack">
            <section class="a-panel a-stack">
              <h2>Picture at the top</h2>
              <app-media-field kind="image" [(value)]="coverImageId" (valueChange)="touch()" />
              <span class="a-help">The site’s name and colours, your address and the unsubscribe link are added by themselves.</span>
            </section>
            <section class="a-panel a-stack">
              <h2>Check it</h2>
              <button class="a-btn" type="button" (click)="showPreview()" [disabled]="busy()">Preview</button>
              <label class="a-field">
                <span>Send a test to</span>
                <input class="a-input" type="email" name="testTo" maxlength="191" [(ngModel)]="testTo" />
              </label>
              <button class="a-btn" type="button" (click)="sendTest()" [disabled]="busy() || !testTo.trim() || !n.emailReady">Send test</button>
            </section>
            <section class="a-panel a-stack">
              <h2>Send it</h2>
              @if (!n.emailReady) {
                <p class="a-small">Email is not set up yet. A super administrator can add the details under System → SMS &amp; email.</p>
              } @else if (!auth.can('newsletters.send')) {
                <p class="a-small">You can write newsletters, but someone with permission to send has to send them.</p>
              } @else if (!n.subscribers) {
                <p class="a-small">Nobody has subscribed yet, so there is no one to send this to.</p>
              } @else if (confirming()) {
                <p>Send to <strong>{{ n.subscribers }}</strong> {{ n.subscribers === 1 ? 'subscriber' : 'subscribers' }} now? It cannot be changed or taken back afterwards.</p>
                <div class="a-toolbar">
                  <button class="a-btn a-btn--primary" type="button" (click)="send()" [disabled]="busy()">{{ busy() ? 'Starting…' : 'Yes, send now' }}</button>
                  <button class="a-btn" type="button" (click)="confirming.set(false)" [disabled]="busy()">Cancel</button>
                </div>
              } @else {
                <button class="a-btn a-btn--primary" type="button" (click)="confirming.set(true)" [disabled]="busy() || !content">
                  Send to {{ n.subscribers }} {{ n.subscribers === 1 ? 'subscriber' : 'subscribers' }}
                </button>
              }
              @if (dirty()) { <span class="a-badge a-badge--changes">Unsaved changes</span> }
            </section>
          </aside>
        </div>

        @if (preview(); as html) {
          <div class="a-modal-backdrop" (click)="preview.set(null)">
            <div class="a-modal a-modal--wide" role="dialog" aria-modal="true" aria-label="Preview" (click)="$event.stopPropagation()">
              <div class="a-toolbar a-toolbar--spread">
                <h2>Preview</h2>
                <button type="button" class="a-btn a-btn--sm" (click)="preview.set(null)">Close</button>
              </div>
              <iframe class="preview" title="Newsletter preview" sandbox [srcdoc]="html"></iframe>
            </div>
          </div>
        }
      }
    } @else if (error()) {
      <section class="a-panel"><p>{{ error() }}</p><a class="a-btn" routerLink="/admin/newsletters">Back to Newsletter</a></section>
    } @else {
      <p class="a-muted">Loading newsletter…</p>
    }
  `,
  styles: `
    .head { margin-bottom: 1rem; }
    .head h1 { margin: 0; font-size: 1.3rem; overflow-wrap: anywhere; }
    .editor { display: grid; grid-template-columns: minmax(0, 1fr) minmax(16rem, 21rem); gap: 1rem; align-items: start; }
    .main-column, .side-column { min-width: 0; }
    .title-input { font-size: 1.15rem; font-weight: 650; }
    .content-panel h2 { margin-bottom: 0.85rem; }
    .a-panel p { margin: 0; }
    .a-panel .a-alert { margin: 0; }
    .bar { height: 0.6rem; border-radius: 999px; background: var(--a-line); overflow: hidden; }
    .bar span { display: block; height: 100%; background: var(--a-primary); transition: width 0.4s ease; }
    .preview { display: block; width: 100%; height: min(70vh, 50rem); margin-top: 0.85rem; border: 1px solid var(--a-line); border-radius: var(--a-radius-sm); background: #eef1f5; }
    summary { cursor: pointer; font-weight: 600; }
    @media (max-width: 900px) { .editor { grid-template-columns: minmax(0, 1fr); } }
  `,
})
export class NewsletterEditor implements OnInit {
  private readonly api = inject(AdminApi);
  private readonly cache = inject(MediaCache);
  private readonly router = inject(Router);
  private readonly titleService = inject(Title);
  private readonly sanitizer = inject(DomSanitizer);
  protected readonly auth = inject(AuthStore);
  protected readonly status = NEWSLETTER_STATUS;
  readonly id = input.required<string>();

  protected readonly item = signal<NewsletterDetail | null>(null);
  protected readonly busy = signal(false);
  protected readonly dirty = signal(false);
  protected readonly confirming = signal(false);
  protected readonly error = signal('');
  protected readonly preview = signal<SafeHtml | null>(null);
  protected readonly message = toastChannel();
  protected readonly waiting = computed(() => (this.item()?.progress.pending ?? 0) + (this.item()?.progress.sending ?? 0));
  protected readonly percent = computed(() => {
    const total = this.item()?.progress.total ?? 0;
    return total ? Math.round(((total - this.waiting()) / total) * 100) : 0;
  });
  protected readonly localSite = computed(() => /\/\/(localhost|127\.|\[::1\])/.test(this.item()?.siteUrl ?? ''));
  protected subject = '';
  protected preheader = '';
  protected content = '';
  protected coverImageId: number | null = null;
  protected testTo = this.auth.user()?.email ?? '';
  private timer?: ReturnType<typeof setTimeout>;
  private left = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.left = true;
      clearTimeout(this.timer);
    });
  }

  ngOnInit() {
    void this.load();
  }

  @HostListener('window:beforeunload', ['$event'])
  protected beforeUnload(event: BeforeUnloadEvent) {
    if (this.dirty()) event.preventDefault();
  }

  protected touch() {
    this.dirty.set(true);
    this.confirming.set(false);
  }

  canLeave() {
    return !this.dirty() || confirm('You have unsaved changes. Leave without saving?');
  }

  private async load(id = Number(this.id())) {
    try {
      this.apply(await this.api.newsletter(id));
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  private apply(n: NewsletterDetail) {
    this.item.set(n);
    this.cache.add(n.coverImage);
    this.subject = n.subject;
    this.preheader = n.preheader;
    this.content = n.content;
    this.coverImageId = n.coverImage?.id ?? null;
    this.dirty.set(false);
    this.confirming.set(false);
    this.titleService.setTitle(`${n.subject} | Newsletter | Admin`);
    if (n.status !== 'draft' && !this.preview()) void this.loadPreview();
    this.follow();
  }

  /** While it is going out, refreshes the numbers every few seconds. */
  private follow() {
    clearTimeout(this.timer);
    const n = this.item();
    if (this.left || n?.status !== 'sending') return;
    this.timer = setTimeout(async () => {
      try {
        const fresh = await this.api.newsletter(n.id);
        // A Pause pressed meanwhile already brought newer news.
        if (this.item() === n) this.item.set(fresh);
      } catch {
        /* tried again at the next refresh */
      }
      this.follow();
    }, REFRESH_MS);
  }

  private async loadPreview() {
    try {
      const { html } = await this.api.previewNewsletter(this.item()!.id);
      // Shown in a sandboxed frame: no scripts, and cut off from the admin page.
      this.preview.set(this.sanitizer.bypassSecurityTrustHtml(html));
    } catch (err) {
      this.message.set({ kind: 'error', text: errorMessage(err) });
    }
  }

  /** Runs one action at a time and shows what went wrong. */
  private async run(action: () => Promise<void>) {
    this.busy.set(true);
    try {
      await action();
    } catch (err) {
      this.message.set({ kind: 'error', text: errorMessage(err) });
    } finally {
      this.busy.set(false);
    }
  }

  private async persist() {
    if (!this.dirty()) return;
    this.apply(
      await this.api.saveNewsletter(this.item()!.id, {
        subject: this.subject.trim(),
        preheader: this.preheader.trim(),
        content: this.content,
        coverImageId: this.coverImageId,
      }),
    );
  }

  protected save() {
    return this.run(async () => {
      await this.persist();
      this.message.set({ kind: 'success', text: 'Draft saved.' });
    });
  }

  protected showPreview() {
    return this.run(async () => {
      await this.persist();
      await this.loadPreview();
    });
  }

  protected sendTest() {
    return this.run(async () => {
      await this.persist();
      const r = await this.api.testNewsletter(this.item()!.id, this.testTo.trim());
      this.message.set(r.ok ? { kind: 'success', text: `Test sent to ${r.recipient}.` } : { kind: 'error', text: r.error ?? 'The test was not sent.' });
    });
  }

  protected send() {
    return this.run(async () => {
      await this.persist();
      this.apply(await this.api.sendNewsletter(this.item()!.id));
    });
  }

  protected act(action: 'pause' | 'resume') {
    return this.run(async () => {
      this.item.set(await (action === 'pause' ? this.api.pauseNewsletter(this.item()!.id) : this.api.resumeNewsletter(this.item()!.id)));
      this.follow();
    });
  }

  protected copy() {
    return this.run(async () => {
      const n = await this.api.copyNewsletter(this.item()!.id);
      // The same screen stays open for the copy, so it is loaded here.
      await this.router.navigate(['/admin/newsletters', n.id]);
      this.preview.set(null);
      this.apply(n);
    });
  }

  protected remove() {
    if (!confirm('Delete this draft? This cannot be undone.')) return;
    return this.run(async () => {
      await this.api.deleteNewsletter(this.item()!.id);
      this.dirty.set(false);
      await this.router.navigateByUrl('/admin/newsletters');
    });
  }
}
