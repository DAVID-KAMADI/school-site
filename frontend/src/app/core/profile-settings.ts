import { DatePipe } from '@angular/common';
import { Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AccountApi, passwordStrength, type MyProfile, type SignedInDevice } from './account-api';
import { errorMessage } from './api-url.interceptor';
import { AuthStore } from './auth';
import { Avatar } from './avatar';

type Tab = 'profile' | 'security' | 'devices';

/**
 * The "My profile" page body, shared by staff (Admin → My account) and applicants (/apply/profile):
 * a header card with the picture, then tabs for details, password and signed-in devices.
 * Styles are self-contained and pick up the admin or public site colours.
 */
@Component({
  selector: 'app-profile-settings',
  imports: [FormsModule, DatePipe, RouterLink, Avatar],
  template: `
    @if (profile(); as p) {
      <!-- Header card -->
      <section class="pf-hero" aria-labelledby="profile-name">
        <div class="pf-hero__cover" aria-hidden="true"></div>
        <div class="pf-hero__body">
          <div class="pf-hero__photo">
            <app-avatar [name]="p.fullName" [url]="p.avatarUrl" size="7rem" />
            <label class="pf-photo-btn" [class.pf-busy]="photoBusy()" title="Change profile picture">
              <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" (change)="pickPhoto($event)" [disabled]="photoBusy()" />
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>
              <span class="pf-sr-only">Change profile picture</span>
            </label>
          </div>
          <div class="pf-hero__text">
            <h1 id="profile-name">{{ p.fullName }}</h1>
            <p class="pf-hero__email">{{ p.email }}</p>
            <div class="pf-chips">
              @for (r of roleLabels(); track r) {<span class="pf-chip">{{ r }}</span>}
              @if (p.accountType === 'staff') {
                <span class="pf-chip" [class.pf-chip--ok]="p.twoFactorEnabled" [class.pf-chip--warn]="!p.twoFactorEnabled">
                  {{ p.twoFactorEnabled ? '✓ Two-step sign-in on' : 'Two-step sign-in off' }}
                </span>
              }
            </div>
          </div>
          <dl class="pf-facts">
            <div><dt>Member since</dt><dd>{{ p.createdAt | date: 'MMM y' }}</dd></div>
            <div><dt>Last sign-in</dt><dd>{{ p.lastLoginAt ? (p.lastLoginAt | date: 'd MMM, HH:mm') : '—' }}</dd></div>
            <div><dt>Password changed</dt><dd>{{ p.passwordChangedAt ? ago(p.passwordChangedAt) : '—' }}</dd></div>
          </dl>
        </div>
        <div class="pf-hero__photo-actions">
          @if (photoBusy()) {
            <span class="pf-muted pf-small">Uploading picture…</span>
          } @else if (p.avatarUrl) {
            <button type="button" class="pf-link" (click)="removePhoto()">Remove picture</button>
          } @else {
            <span class="pf-muted pf-small">Add a clear photo of your face so people recognise you.</span>
          }
        </div>
      </section>

      @if (notice(); as n) {
        <div class="pf-notice" [class.pf-notice--error]="n.kind === 'error'" role="status">{{ n.text }}</div>
      }

      <!-- Tabs -->
      <div class="pf-tabs" role="tablist" aria-label="Profile sections">
        @for (t of tabs; track t.key) {
          <button type="button" role="tab" class="pf-tab" [class.pf-on]="tab() === t.key" [attr.aria-selected]="tab() === t.key" (click)="openTab(t.key)">
            {{ t.label }}
          </button>
        }
      </div>

      @switch (tab()) {
        @case ('profile') {
          <section class="pf-card">
            <header><h2>Personal information</h2><p class="pf-muted">How you appear{{ p.accountType === 'staff' ? ' to colleagues and in the audit log' : ' to the admissions office' }}.</p></header>
            @if (p.detailsLocked) {
              <p class="pf-lock">🔒 Your application has been submitted, so your <strong>name</strong> and <strong>email</strong> can only be changed by the admissions office. You can still update your phone number, picture and password.</p>
            }
            <form class="pf-grid" (ngSubmit)="saveProfile()">
              <label class="pf-field">
                <span>Full name</span>
                <input name="fullName" [(ngModel)]="form.fullName" autocomplete="name" maxlength="150" required [disabled]="p.detailsLocked" />
              </label>
              <label class="pf-field">
                <span>Phone</span>
                <input name="phone" type="tel" [(ngModel)]="form.phone" autocomplete="tel" maxlength="30" placeholder="e.g. 0712 345 678" />
              </label>
              <label class="pf-field pf-field--wide">
                <span>Email address</span>
                <input name="email" type="email" [(ngModel)]="form.email" autocomplete="email" maxlength="191" required [disabled]="p.detailsLocked" />
                <small class="pf-muted">You sign in with this address{{ p.accountType === 'applicant' ? ' and we send admission news to it' : '' }}.</small>
              </label>
              @if (emailChanged()) {
                <label class="pf-field pf-field--wide pf-confirm">
                  <span>Current password</span>
                  <input name="confirmPw" type="password" [(ngModel)]="form.currentPassword" autocomplete="current-password" required />
                  <small class="pf-muted">To protect your account, confirm your password before changing your email.</small>
                </label>
              }
              <div class="pf-actions pf-field--wide">
                <button type="button" class="pf-btn" (click)="resetForm()" [disabled]="busy() || !dirty()">Cancel</button>
                <button type="submit" class="pf-btn pf-btn--primary" [disabled]="busy() || !dirty()">{{ busy() ? 'Saving…' : 'Save changes' }}</button>
              </div>
            </form>
          </section>
        }
        @case ('security') {
          <section class="pf-card">
            <header><h2>Password</h2><p class="pf-muted">Changing it signs you out on your other devices.</p></header>
            <form class="pf-stack pf-narrow" (ngSubmit)="changePassword()">
              <label class="pf-field">
                <span>Current password</span>
                <input name="cur" [type]="showPw() ? 'text' : 'password'" autocomplete="current-password" required [(ngModel)]="pw.current" />
              </label>
              <label class="pf-field">
                <span>New password</span>
                <input name="new" [type]="showPw() ? 'text' : 'password'" autocomplete="new-password" minlength="12" required [(ngModel)]="pw.next" (ngModelChange)="pwNext.set($event)" />
                <div class="pf-meter" [attr.data-score]="strength().score" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
                <small class="pf-muted">{{ strength().label ? strength().label + ' · ' : '' }}At least 12 characters. A short sentence is easy to remember and hard to guess.</small>
              </label>
              <label class="pf-field">
                <span>Repeat new password</span>
                <input name="again" [type]="showPw() ? 'text' : 'password'" autocomplete="new-password" required [(ngModel)]="pw.again" />
                @if (pw.again && pw.again !== pw.next) {<small class="pf-error">The two passwords are different.</small>}
              </label>
              <label class="pf-check"><input type="checkbox" [checked]="showPw()" (change)="showPw.set(!showPw())" /> Show passwords</label>
              <div class="pf-actions">
                <button type="submit" class="pf-btn pf-btn--primary" [disabled]="busy() || !pw.current || pw.next.length < 12 || pw.next !== pw.again">{{ busy() ? 'Changing…' : 'Change password' }}</button>
              </div>
            </form>
          </section>
          @if (p.accountType === 'staff') {
            <section class="pf-card pf-row-card">
              <div>
                <h2>Two-step sign-in</h2>
                <p class="pf-muted">{{ p.twoFactorEnabled ? 'On: you enter a code from your authenticator app when you sign in.' : 'Off: add a code from an authenticator app to protect your account.' }}</p>
              </div>
              @if (p.twoFactorEnabled) {
                <span class="pf-chip pf-chip--ok">✓ Protected</span>
              } @else {
                <a class="pf-btn pf-btn--primary" routerLink="/admin/two-step-setup">Set up</a>
              }
            </section>
          }
        }
        @case ('devices') {
          <section class="pf-card">
            <header><h2>Signed-in devices</h2><p class="pf-muted">Don't recognise one, or used a shared or cyber-café computer? Sign it out.</p></header>
            <ul class="pf-devices">
              @for (d of devices(); track d.id) {
                <li>
                  <span class="pf-device-icon" aria-hidden="true">{{ isPhone(d.device) ? '📱' : '💻' }}</span>
                  <span class="pf-device-text">
                    <strong>{{ d.device }}</strong>
                    @if (d.current) {<span class="pf-chip pf-chip--ok">This device</span>}
                    <small class="pf-muted">{{ d.ipAddress ?? 'Unknown network' }} · active {{ ago(d.lastSeenAt) }} · signed in {{ d.signedInAt | date: 'd MMM y' }}</small>
                  </span>
                  @if (!d.current) {
                    <button type="button" class="pf-btn pf-btn--sm" (click)="endDevice(d)" [disabled]="busy()">Sign out</button>
                  }
                </li>
              } @empty {
                <li class="pf-muted">{{ devicesLoaded() ? 'Only this device.' : 'Loading…' }}</li>
              }
            </ul>
            <div class="pf-actions pf-actions--start">
              <button type="button" class="pf-btn pf-btn--danger" (click)="signOutEverywhere()">Sign out of all devices</button>
            </div>
          </section>
        }
      }
    } @else if (loadError()) {
      <div class="pf-notice pf-notice--error" role="alert">{{ loadError() }}</div>
    } @else {
      <div class="pf-skeleton" aria-busy="true" aria-label="Loading your profile"></div>
    }
  `,
  styles: `
    :host {
      --pf-accent: var(--a-primary, var(--action, #0345bf));
      --pf-deep: var(--a-navy, var(--primary, #0033a0));
      --pf-line: var(--a-line, var(--line, #e3e8ef));
      --pf-surface: var(--a-panel, var(--surface, #fff));
      --pf-muted: var(--a-muted, var(--muted, #5b6575));
      --pf-text: var(--a-text, var(--ink, #1d2027));
      --pf-radius: var(--a-radius, var(--radius, 14px));
      --pf-ok: var(--a-success, var(--success, #12804a));
      --pf-danger: var(--a-danger, var(--danger, #b42318));
      display: block; max-width: 60rem; color: var(--pf-text);
    }
    .pf-sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    .pf-muted { color: var(--pf-muted); }
    .pf-small { font-size: 0.85rem; }

    .pf-hero { position: relative; background: var(--pf-surface); border: 1px solid var(--pf-line); border-radius: calc(var(--pf-radius) + 4px); overflow: hidden; box-shadow: 0 1px 2px rgb(16 24 40 / 0.05), 0 12px 32px -18px rgb(16 24 40 / 0.25); }
    .pf-hero__cover {
      height: 8.5rem;
      background:
        radial-gradient(60% 120% at 85% 0%, color-mix(in srgb, var(--a-accent, var(--accent, #ef6d00)) 55%, transparent), transparent 70%),
        radial-gradient(50% 120% at 10% 100%, color-mix(in srgb, var(--pf-accent) 70%, transparent), transparent 70%),
        linear-gradient(120deg, var(--pf-deep), var(--pf-accent));
    }
    .pf-hero__body { display: grid; grid-template-columns: auto 1fr auto; gap: 0.5rem 1.5rem; align-items: center; padding: 0.9rem 1.75rem 0.25rem; }
    .pf-hero__photo { align-self: start; margin-top: -4.25rem; position: relative; padding: 0.3rem; background: var(--pf-surface); border-radius: 50%; box-shadow: 0 6px 18px rgb(16 24 40 / 0.18); }
    .pf-photo-btn { position: absolute; right: 0.25rem; bottom: 0.25rem; display: grid; place-items: center; width: 2.3rem; height: 2.3rem; border-radius: 50%; background: var(--pf-accent); color: #fff; border: 3px solid var(--pf-surface); cursor: pointer; transition: transform 0.15s ease, background 0.15s ease; }
    .pf-photo-btn:hover { transform: scale(1.08); }
    .pf-photo-btn:focus-within { outline: 3px solid color-mix(in srgb, var(--pf-accent) 40%, transparent); outline-offset: 2px; }
    .pf-photo-btn.pf-busy { opacity: 0.6; cursor: progress; }
    .pf-photo-btn input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
    .pf-photo-btn svg { width: 1.05rem; height: 1.05rem; fill: none; stroke: currentColor; stroke-width: 2; stroke-linejoin: round; }
    .pf-hero__text { min-width: 0; }
    .pf-hero__text h1 { margin: 0; font-size: clamp(1.4rem, 2.4vw, 1.85rem); line-height: 1.15; letter-spacing: -0.015em; overflow-wrap: anywhere; }
    .pf-hero__email { margin: 0.2rem 0 0.6rem; color: var(--pf-muted); overflow-wrap: anywhere; }
    .pf-chips { display: flex; flex-wrap: wrap; gap: 0.35rem; }
    .pf-chip { display: inline-flex; align-items: center; padding: 0.2rem 0.65rem; border-radius: 999px; font-size: 0.78rem; font-weight: 650; background: color-mix(in srgb, var(--pf-accent) 10%, transparent); color: var(--pf-accent); white-space: nowrap; }
    .pf-chip--ok { background: color-mix(in srgb, var(--pf-ok) 12%, transparent); color: var(--pf-ok); }
    .pf-chip--warn { background: #fff3e0; color: #8a4b00; }
    .pf-facts { display: flex; gap: 1.5rem; margin: 0; padding-bottom: 0.5rem; }
    .pf-facts div { display: grid; gap: 0.1rem; }
    .pf-facts dt { font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--pf-muted); }
    .pf-facts dd { margin: 0; font-weight: 650; white-space: nowrap; }
    .pf-hero__photo-actions { padding: 0.25rem 1.75rem 1.1rem calc(1.75rem + 0.3rem); min-height: 1.5rem; }
    .pf-link { background: none; border: 0; padding: 0; font: inherit; font-size: 0.88rem; color: var(--pf-danger); text-decoration: underline; cursor: pointer; }

    .pf-notice { margin: 1rem 0 0; padding: 0.75rem 1rem; border-radius: 10px; background: color-mix(in srgb, var(--pf-ok) 10%, #fff); color: var(--pf-ok); border: 1px solid color-mix(in srgb, var(--pf-ok) 30%, transparent); font-weight: 600; }
    .pf-notice--error { background: #fdf0ef; color: #7a1a12; border-color: #f2c4bf; }

    .pf-tabs { display: flex; gap: 0.25rem; margin: 1.5rem 0 1rem; border-bottom: 1px solid var(--pf-line); overflow-x: auto; overflow-y: hidden; scrollbar-width: none; }
    .pf-tab { flex: none; background: none; border: 0; border-radius: 0; padding: 0.75rem 1rem; font: inherit; font-weight: 650; color: var(--pf-muted); cursor: pointer; }
    .pf-tab:hover { color: var(--pf-text); }
    .pf-tab.pf-on { color: var(--pf-accent); box-shadow: inset 0 -3px 0 var(--pf-accent); }

    .pf-card { background: var(--pf-surface); border: 1px solid var(--pf-line); border-radius: var(--pf-radius); padding: clamp(1.1rem, 3vw, 1.75rem); margin-bottom: 1rem; }
    .pf-card header { margin-bottom: 1.25rem; }
    .pf-card h2 { margin: 0 0 0.2rem; font-size: 1.15rem; }
    .pf-card header p, .pf-row-card p { margin: 0; }
    .pf-row-card { display: flex; flex-wrap: wrap; gap: 1rem; align-items: center; justify-content: space-between; }
    .pf-lock { margin: 0 0 1.25rem; padding: 0.75rem 1rem; border-radius: 10px; background: #fff7e8; color: #6b3e00; border: 1px solid #f2d49b; font-size: 0.93rem; }

    .pf-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem 1.25rem; }
    .pf-field--wide { grid-column: 1 / -1; }
    .pf-stack { display: grid; gap: 1rem; }
    .pf-narrow { max-width: 26rem; }
    .pf-field { display: grid; gap: 0.35rem; }
    .pf-field > span { font-weight: 650; font-size: 0.92rem; }
    .pf-field input { width: 100%; padding: 0.65rem 0.8rem; border: 1px solid var(--a-line-strong, #c4ccd8); border-radius: 10px; font: inherit; color: inherit; background: #fff; }
    .pf-field input:focus { outline: 3px solid color-mix(in srgb, var(--pf-accent) 25%, transparent); border-color: var(--pf-accent); }
    .pf-field input:disabled { background: #f4f6f9; color: var(--pf-muted); }
    .pf-field small { font-size: 0.83rem; }
    .pf-confirm { padding: 0.9rem 1rem; border-radius: 10px; background: color-mix(in srgb, var(--pf-accent) 6%, #fff); border: 1px dashed color-mix(in srgb, var(--pf-accent) 35%, transparent); }
    .pf-error { color: var(--pf-danger); }
    .pf-check { display: flex; gap: 0.5rem; align-items: center; font-size: 0.92rem; cursor: pointer; }
    .pf-check input { accent-color: var(--pf-accent); width: 1rem; height: 1rem; }

    .pf-meter { display: grid; grid-template-columns: repeat(4, 1fr); gap: 0.3rem; margin-top: 0.2rem; }
    .pf-meter i { height: 0.3rem; border-radius: 999px; background: var(--pf-line); transition: background 0.2s ease; }
    .pf-meter[data-score='1'] i:nth-child(-n + 1) { background: #d64545; }
    .pf-meter[data-score='2'] i:nth-child(-n + 2) { background: #e8a33d; }
    .pf-meter[data-score='3'] i:nth-child(-n + 3) { background: #4aa564; }
    .pf-meter[data-score='4'] i { background: var(--pf-ok); }

    .pf-actions { display: flex; flex-wrap: wrap; gap: 0.6rem; justify-content: flex-end; padding-top: 0.25rem; }
    .pf-actions--start { justify-content: flex-start; margin-top: 1rem; }
    .pf-btn { display: inline-flex; align-items: center; justify-content: center; gap: 0.4rem; min-height: 2.6rem; padding: 0.5rem 1.15rem; border-radius: 10px; border: 1px solid var(--a-line-strong, #c4ccd8); background: #fff; color: var(--pf-text); font: inherit; font-weight: 650; cursor: pointer; text-decoration: none; }
    .pf-btn:hover:not(:disabled) { border-color: var(--pf-accent); color: var(--pf-accent); }
    .pf-btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .pf-btn--primary { background: var(--pf-accent); border-color: var(--pf-accent); color: #fff; }
    .pf-btn--primary:hover:not(:disabled) { color: #fff; filter: brightness(1.08); }
    .pf-btn--danger { color: var(--pf-danger); border-color: color-mix(in srgb, var(--pf-danger) 40%, transparent); }
    .pf-btn--danger:hover:not(:disabled) { background: var(--pf-danger); color: #fff; border-color: var(--pf-danger); }
    .pf-btn--sm { min-height: 2.1rem; padding: 0.3rem 0.8rem; font-size: 0.88rem; }

    .pf-devices { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
    .pf-devices li { display: flex; align-items: center; gap: 0.9rem; padding: 0.8rem 1rem; border: 1px solid var(--pf-line); border-radius: 12px; }
    .pf-device-icon { display: grid; place-items: center; flex: none; width: 2.5rem; height: 2.5rem; border-radius: 10px; background: color-mix(in srgb, var(--pf-accent) 8%, #fff); font-size: 1.2rem; }
    .pf-device-text { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; gap: 0.2rem 0.5rem; align-items: center; }
    .pf-device-text small { flex-basis: 100%; overflow-wrap: anywhere; }

    .pf-skeleton { height: 16rem; border-radius: var(--pf-radius); background: linear-gradient(90deg, #eef1f5 25%, #f6f8fa 50%, #eef1f5 75%); background-size: 200% 100%; animation: shimmer 1.2s infinite linear; }
    @keyframes shimmer { to { background-position: -200% 0; } }

    @media (max-width: 760px) {
      .pf-hero__cover { height: 6.5rem; }
      .pf-hero__body { grid-template-columns: 1fr; justify-items: center; text-align: center; padding: 0 1.1rem 0.25rem; }
      .pf-hero__photo { align-self: center; margin-top: -3.75rem; }
      .pf-chips { justify-content: center; }
      .pf-facts { flex-wrap: wrap; justify-content: center; gap: 0.75rem 1.25rem; padding-top: 0.5rem; }
      .pf-hero__photo-actions { text-align: center; padding: 0.25rem 1rem 1rem; }
      .pf-grid { grid-template-columns: 1fr; }
      .pf-actions .pf-btn { flex: 1 1 auto; }
    }
    @media (prefers-reduced-motion: reduce) { .pf-skeleton { animation: none; } }
  `,
})
export class ProfileSettings {
  private readonly api = inject(AccountApi);
  private readonly auth = inject(AuthStore);
  private readonly router = inject(Router);
  /** Where to go after "sign out of all devices". */
  readonly signedOutUrl = input('/');

  protected readonly tabs: { key: Tab; label: string }[] = [
    { key: 'profile', label: 'Profile' },
    { key: 'security', label: 'Password & security' },
    { key: 'devices', label: 'Devices' },
  ];
  protected readonly tab = signal<Tab>('profile');
  protected readonly profile = signal<MyProfile | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly devices = signal<SignedInDevice[]>([]);
  protected readonly devicesLoaded = signal(false);
  protected readonly busy = signal(false);
  protected readonly photoBusy = signal(false);
  protected readonly showPw = signal(false);
  protected readonly notice = signal<{ kind: 'ok' | 'error'; text: string } | null>(null);

  protected form = { fullName: '', email: '', phone: '', currentPassword: '' };
  protected pw = { current: '', next: '', again: '' };
  protected readonly pwNext = signal('');
  protected readonly strength = computed(() => passwordStrength(this.pwNext()));

  protected readonly roleLabels = computed(() => {
    const p = this.profile();
    if (!p) return [];
    if (p.accountType === 'applicant') return ['Applicant'];
    return (this.auth.user()?.roles ?? []).map((r) => r.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()));
  });

  constructor() {
    void this.load();
  }

  private async load() {
    try {
      this.profile.set(await this.api.profile());
      this.resetForm();
    } catch (err) {
      this.loadError.set(errorMessage(err));
    }
  }

  protected openTab(t: Tab) {
    this.tab.set(t);
    this.notice.set(null);
    if (t === 'devices') void this.loadDevices();
  }

  private async loadDevices() {
    try {
      this.devices.set(await this.api.sessions());
    } catch (err) {
      this.flash('error', errorMessage(err));
    } finally {
      this.devicesLoaded.set(true);
    }
  }

  protected resetForm() {
    const p = this.profile();
    if (!p) return;
    this.form = { fullName: p.fullName, email: p.email, phone: p.phone ?? '', currentPassword: '' };
  }

  protected emailChanged() {
    const p = this.profile();
    return !!p && this.form.email.trim().toLowerCase() !== p.email;
  }

  protected dirty() {
    const p = this.profile();
    return !!p && (this.form.fullName.trim() !== p.fullName || this.emailChanged() || this.form.phone.trim() !== (p.phone ?? ''));
  }

  protected async saveProfile() {
    const p = this.profile();
    if (!p || !this.dirty()) return;
    this.busy.set(true);
    try {
      const changes: Parameters<AccountApi['update']>[0] = { phone: this.form.phone.trim() };
      if (!p.detailsLocked) {
        changes.fullName = this.form.fullName.trim();
        if (this.emailChanged()) {
          changes.email = this.form.email.trim();
          changes.currentPassword = this.form.currentPassword;
        }
      }
      this.profile.set(await this.api.update(changes));
      this.resetForm();
      this.flash('ok', 'Your profile has been updated.');
    } catch (err) {
      this.flash('error', errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected async pickPhoto(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) return this.flash('error', 'The picture must be 8 MB or smaller.');
    this.photoBusy.set(true);
    try {
      const url = await this.api.uploadAvatar(file);
      this.profile.update((p) => (p ? { ...p, avatarUrl: url } : p));
      this.flash('ok', 'Profile picture updated.');
    } catch (err) {
      this.flash('error', errorMessage(err));
    } finally {
      this.photoBusy.set(false);
    }
  }

  protected async removePhoto() {
    this.photoBusy.set(true);
    try {
      await this.api.removeAvatar();
      this.profile.update((p) => (p ? { ...p, avatarUrl: null } : p));
      this.flash('ok', 'Profile picture removed.');
    } catch (err) {
      this.flash('error', errorMessage(err));
    } finally {
      this.photoBusy.set(false);
    }
  }

  protected async changePassword() {
    if (this.pw.next !== this.pw.again) return;
    this.busy.set(true);
    try {
      await this.auth.changePassword(this.pw.current, this.pw.next);
      this.pw = { current: '', next: '', again: '' };
      this.pwNext.set('');
      this.profile.set(await this.api.profile());
      this.flash('ok', 'Password changed. Your other devices have been signed out.');
    } catch (err) {
      this.flash('error', errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected async endDevice(d: SignedInDevice) {
    this.busy.set(true);
    try {
      await this.api.endSession(d.id);
      this.devices.update((list) => list.filter((x) => x.id !== d.id));
      this.flash('ok', `${d.device} has been signed out.`);
    } catch (err) {
      this.flash('error', errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected async signOutEverywhere() {
    await this.auth.logout(true);
    await this.router.navigateByUrl(this.signedOutUrl());
  }

  protected isPhone(device: string) {
    return /iPhone|Android|iPad/.test(device);
  }

  protected ago(iso: string): string {
    const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 60) return 'just now';
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
    const d = Math.round(h / 24);
    if (d < 30) return `${d} day${d === 1 ? '' : 's'} ago`;
    const mo = Math.round(d / 30);
    if (mo < 12) return `${mo} month${mo === 1 ? '' : 's'} ago`;
    const y = Math.round(mo / 12);
    return `${y} year${y === 1 ? '' : 's'} ago`;
  }

  private flash(kind: 'ok' | 'error', text: string) {
    this.notice.set({ kind, text });
  }
}
