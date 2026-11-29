import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Title } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { STATUS_LABELS } from '../../core/admissions';
import { errorMessage } from '../../core/api-url.interceptor';
import { AuthStore } from '../../core/auth';
import { Avatar } from '../../core/avatar';
import { AdminApi, type ApplicantDetail as Detail } from '../api';
import { toastChannel } from '../toast';

type Tab = 'account' | 'personal' | 'nextOfKin';

const GENDERS = [
  { v: 'female', l: 'Female' },
  { v: 'male', l: 'Male' },
  { v: 'prefer_not_to_say', l: 'Prefer not to say' },
];
const ID_TYPES = [
  { v: 'national_id', l: 'National ID' },
  { v: 'birth_certificate', l: 'Birth certificate' },
  { v: 'passport', l: 'Passport' },
  { v: 'alien_id', l: 'Alien ID' },
];

/**
 * Admissions → Applicants → one applicant: their account (name, email, phone, picture) and the
 * personal details and next of kin on their latest application, which staff can correct.
 */
@Component({
  selector: 'app-applicant-detail',
  imports: [FormsModule, DatePipe, RouterLink, Avatar],
  template: `
    <a class="back" routerLink="/admin/applicants">← All applicants</a>

    @if (detail(); as d) {
      <section class="hero a-panel">
        <div class="photo">
          <app-avatar [name]="d.account.fullName" [url]="d.account.avatarUrl" size="5.5rem" />
          <label class="photo-btn" title="Upload a picture for this applicant">
            <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" (change)="pickPhoto($event)" [disabled]="busy()" />
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>
            <span class="sr-only">Upload picture</span>
          </label>
        </div>
        <div class="who">
          <h1>{{ d.account.fullName }}</h1>
          <p class="a-muted">{{ d.account.email }}@if (d.account.phone) { · {{ d.account.phone }} }</p>
          <div class="badges">
            <span class="a-badge" [class.a-badge--live]="d.account.status === 'active'">{{ d.account.status === 'active' ? 'Active account' : 'Disabled' }}</span>
            @if (d.application; as app) {
              <span class="a-badge">{{ statusLabel(app.status) }}</span>
              @if (app.applicationNumber && app.submitted && canViewApplications()) {
                <a class="a-small" [routerLink]="['/admin/applications', app.id]">Open application {{ app.applicationNumber }} →</a>
              }
            } @else {
              <span class="a-badge">No application yet</span>
            }
          </div>
        </div>
        <dl class="facts">
          <div><dt>Registered</dt><dd>{{ d.account.createdAt | date: 'd MMM y' }}</dd></div>
          <div><dt>Last sign-in</dt><dd>{{ d.account.lastLoginAt ? (d.account.lastLoginAt | date: 'd MMM y, HH:mm') : 'Never' }}</dd></div>
          @if (d.account.avatarUrl) {
            <div><dt>Picture</dt><dd><button type="button" class="a-link-btn danger" (click)="removePhoto()" [disabled]="busy()">Remove</button></dd></div>
          }
        </dl>
      </section>

      <div class="tabs" role="tablist">
        @for (t of tabs; track t.key) {
          <button type="button" role="tab" class="tab" [class.on]="tab() === t.key" [attr.aria-selected]="tab() === t.key" [disabled]="t.key !== 'account' && !d.application" (click)="openTab(t.key)">{{ t.label }}</button>
        }
      </div>

      @if (tab() !== 'account' && d.application?.submitted) {
        <div class="a-alert a-alert--info">
          This application has been submitted. Corrections must still be complete, and each change is noted in the application's history and the audit log.
        </div>
      }

      @switch (tab()) {
        @case ('account') {
          <form class="a-panel grid" (ngSubmit)="saveAccount()">
            <h2 class="wide">Account</h2>
            <label class="a-field"><span>Full name</span><input class="a-input" name="fullName" maxlength="150" required [(ngModel)]="acct.fullName" /></label>
            <label class="a-field"><span>Phone</span><input class="a-input" name="phone" type="tel" maxlength="30" [(ngModel)]="acct.phone" /></label>
            <label class="a-field wide">
              <span>Email address</span>
              <input class="a-input" name="email" type="email" maxlength="191" required [(ngModel)]="acct.email" />
              <span class="a-help">The applicant signs in with this address. Tell them if you change it.</span>
            </label>
            <div class="wide actions">
              <button class="a-btn a-btn--primary" type="submit" [disabled]="busy()">{{ busy() ? 'Saving…' : 'Save account' }}</button>
            </div>
          </form>
        }
        @case ('personal') {
          <form class="a-panel grid" (ngSubmit)="saveSection('personal')">
            <h2 class="wide">Personal details</h2>
            @for (f of nameFields; track f.k) {
              <label class="a-field" [class.err]="issue(f.k)"><span>{{ f.l }}</span><input class="a-input" [name]="f.k" [(ngModel)]="personal[f.k]" />@if (issue(f.k); as m) {<span class="a-error">{{ m }}</span>}</label>
            }
            <label class="a-field" [class.err]="issue('dateOfBirth')"><span>Date of birth</span><input class="a-input" type="date" name="dob" [(ngModel)]="personal['dateOfBirth']" />@if (issue('dateOfBirth'); as m) {<span class="a-error">{{ m }}</span>}</label>
            <label class="a-field" [class.err]="issue('gender')">
              <span>Gender</span>
              <select class="a-input" name="gender" [(ngModel)]="personal['gender']"><option value="">—</option>@for (g of genders; track g.v) {<option [value]="g.v">{{ g.l }}</option>}</select>
              @if (issue('gender'); as m) {<span class="a-error">{{ m }}</span>}
            </label>
            <label class="a-field" [class.err]="issue('nationality')"><span>Nationality</span><input class="a-input" name="nationality" [(ngModel)]="personal['nationality']" />@if (issue('nationality'); as m) {<span class="a-error">{{ m }}</span>}</label>
            <label class="a-field" [class.err]="issue('idType')">
              <span>ID type</span>
              <select class="a-input" name="idType" [(ngModel)]="personal['idType']"><option value="">—</option>@for (t of idTypes; track t.v) {<option [value]="t.v">{{ t.l }}</option>}</select>
              @if (issue('idType'); as m) {<span class="a-error">{{ m }}</span>}
            </label>
            <label class="a-field" [class.err]="issue('idNumber')"><span>ID number</span><input class="a-input" name="idNumber" [(ngModel)]="personal['idNumber']" />@if (issue('idNumber'); as m) {<span class="a-error">{{ m }}</span>}</label>
            <label class="a-field" [class.err]="issue('phone')"><span>Phone</span><input class="a-input" type="tel" name="pphone" [(ngModel)]="personal['phone']" />@if (issue('phone'); as m) {<span class="a-error">{{ m }}</span>}</label>
            <label class="a-field" [class.err]="issue('country')">
              <span>Country of residence</span>
              <select class="a-input" name="country" [(ngModel)]="personal['country']"><option value="">—</option>@for (c of d.choices.countries; track c) {<option [value]="c">{{ c }}</option>}</select>
              @if (issue('country'); as m) {<span class="a-error">{{ m }}</span>}
            </label>
            @if (personal['country'] === 'Kenya') {
              <label class="a-field" [class.err]="issue('county')">
                <span>County</span>
                <select class="a-input" name="county" [(ngModel)]="personal['county']"><option value="">—</option>@for (c of d.choices.counties; track c) {<option [value]="c">{{ c }}</option>}</select>
                @if (issue('county'); as m) {<span class="a-error">{{ m }}</span>}
              </label>
            } @else {
              <label class="a-field" [class.err]="issue('region')"><span>Region or city</span><input class="a-input" name="region" [(ngModel)]="personal['region']" />@if (issue('region'); as m) {<span class="a-error">{{ m }}</span>}</label>
            }
            <label class="a-field wide" [class.err]="issue('address')"><span>Address</span><textarea class="a-textarea" rows="2" name="address" [(ngModel)]="personal['address']"></textarea>@if (issue('address'); as m) {<span class="a-error">{{ m }}</span>}</label>
            <label class="a-field wide" [class.err]="issue('disability')"><span>Disability or support needs <span class="a-muted">(optional)</span></span><textarea class="a-textarea" rows="2" name="disability" [(ngModel)]="personal['disability']"></textarea>@if (issue('disability'); as m) {<span class="a-error">{{ m }}</span>}</label>
            <div class="wide actions">
              <button class="a-btn" type="button" (click)="resetForms()" [disabled]="busy()">Undo changes</button>
              <button class="a-btn a-btn--primary" type="submit" [disabled]="busy()">{{ busy() ? 'Saving…' : 'Save personal details' }}</button>
            </div>
          </form>
        }
        @case ('nextOfKin') {
          <form class="a-panel grid" (ngSubmit)="saveSection('nextOfKin')">
            <h2 class="wide">Next of kin</h2>
            @for (f of kinFields; track f.k) {
              <label class="a-field" [class.err]="issue(f.k)"><span>{{ f.l }}</span><input class="a-input" [type]="f.t" [name]="'kin-' + f.k" [(ngModel)]="nextOfKin[f.k]" />@if (issue(f.k); as m) {<span class="a-error">{{ m }}</span>}</label>
            }
            <div class="wide actions">
              <button class="a-btn" type="button" (click)="resetForms()" [disabled]="busy()">Undo changes</button>
              <button class="a-btn a-btn--primary" type="submit" [disabled]="busy()">{{ busy() ? 'Saving…' : 'Save next of kin' }}</button>
            </div>
          </form>
        }
      }
    } @else if (error()) {
      <div class="a-alert a-alert--error">{{ error() }}</div>
    } @else {
      <p class="a-muted">Loading…</p>
    }
  `,
  styles: `
    .back { display: inline-block; margin-bottom: 0.75rem; font-weight: 600; text-decoration: none; }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    .hero { display: grid; grid-template-columns: auto 1fr auto; gap: 1rem 1.5rem; align-items: center; position: relative; overflow: hidden; }
    .hero::before { content: ''; position: absolute; inset: 0 0 auto; height: 4px; background: linear-gradient(90deg, var(--a-navy), var(--a-primary), var(--a-accent)); }
    .photo { position: relative; }
    .photo-btn { position: absolute; right: -0.1rem; bottom: -0.1rem; display: grid; place-items: center; width: 2rem; height: 2rem; border-radius: 50%; background: var(--a-primary); color: #fff; border: 3px solid var(--a-panel); cursor: pointer; }
    .photo-btn input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
    .photo-btn svg { width: 0.95rem; height: 0.95rem; fill: none; stroke: currentColor; stroke-width: 2; }
    .who { min-width: 0; }
    .who h1 { margin: 0; font-size: 1.5rem; overflow-wrap: anywhere; }
    .who p { margin: 0.2rem 0 0.5rem; overflow-wrap: anywhere; }
    .badges { display: flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; }
    .facts { display: grid; gap: 0.5rem; margin: 0; }
    .facts div { display: grid; }
    .facts dt { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--a-muted); }
    .facts dd { margin: 0; font-weight: 600; }
    .danger { color: var(--a-danger); }
    .tabs { display: flex; gap: 0.25rem; margin: 1.25rem 0 1rem; border-bottom: 1px solid var(--a-line); overflow-x: auto; }
    .tab { flex: none; background: none; border: 0; border-bottom: 3px solid transparent; padding: 0.65rem 1rem; font: inherit; font-weight: 600; color: var(--a-muted); cursor: pointer; margin-bottom: -1px; }
    .tab.on { color: var(--a-primary); border-bottom-color: var(--a-primary); }
    .tab:disabled { opacity: 0.45; cursor: not-allowed; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem 1.25rem; }
    .grid h2 { margin: 0; font-size: 1.1rem; }
    .wide { grid-column: 1 / -1; }
    .actions { display: flex; gap: 0.5rem; justify-content: flex-end; flex-wrap: wrap; }
    .err .a-input, .err .a-textarea { border-color: var(--a-danger); }
    .a-alert { margin-bottom: 1rem; }
    @media (max-width: 800px) {
      .hero { grid-template-columns: auto 1fr; }
      .facts { grid-column: 1 / -1; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); }
      .grid { grid-template-columns: 1fr; }
    }
  `,
})
export class ApplicantDetail {
  readonly id = input.required<string>();
  private readonly api = inject(AdminApi);
  private readonly auth = inject(AuthStore);
  private readonly title = inject(Title);
  protected readonly message = toastChannel();

  protected readonly tabs: { key: Tab; label: string }[] = [
    { key: 'account', label: 'Account' },
    { key: 'personal', label: 'Personal details' },
    { key: 'nextOfKin', label: 'Next of kin' },
  ];
  protected readonly genders = GENDERS;
  protected readonly idTypes = ID_TYPES;
  protected readonly nameFields = [
    { k: 'firstName', l: 'First name' },
    { k: 'middleName', l: 'Middle name' },
    { k: 'lastName', l: 'Last name' },
  ];
  protected readonly kinFields = [
    { k: 'name', l: 'Full name', t: 'text' },
    { k: 'relationship', l: 'Relationship', t: 'text' },
    { k: 'phone', l: 'Phone', t: 'tel' },
    { k: 'email', l: 'Email (optional)', t: 'email' },
  ];

  protected readonly tab = signal<Tab>('account');
  protected readonly detail = signal<Detail | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly issues = signal<Record<string, string>>({});

  protected acct = { fullName: '', email: '', phone: '' };
  protected personal: Record<string, string> = {};
  protected nextOfKin: Record<string, string> = {};

  constructor() {
    this.title.setTitle('Applicant | Admin');
    queueMicrotask(() => void this.load());
  }

  private async load() {
    try {
      this.show(await this.api.applicant(Number(this.id())));
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  private show(d: Detail) {
    this.detail.set(d);
    this.title.setTitle(`${d.account.fullName} | Applicants | Admin`);
    this.resetForms();
  }

  protected resetForms() {
    const d = this.detail();
    if (!d) return;
    this.acct = { fullName: d.account.fullName, email: d.account.email, phone: d.account.phone ?? '' };
    const asText = (o: Record<string, unknown> | undefined) =>
      Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [k, v == null ? '' : String(v)]));
    this.personal = asText(d.application?.personal);
    this.nextOfKin = asText(d.application?.nextOfKin);
    this.issues.set({});
  }

  protected openTab(t: Tab) {
    this.tab.set(t);
    this.issues.set({});
  }

  protected issue(field: string) {
    return this.issues()[field] ?? null;
  }

  protected canViewApplications() {
    return this.auth.can('applications.view');
  }

  protected statusLabel(s: string) {
    return STATUS_LABELS[s] ?? s;
  }

  protected async saveAccount() {
    await this.run(async (d) => {
      this.show(await this.api.editApplicant(d.account.id, { ...this.acct }));
      this.message.set({ kind: 'success', text: 'Account details saved.' });
    });
  }

  protected async saveSection(key: 'personal' | 'nextOfKin') {
    await this.run(async (d) => {
      const data = key === 'personal' ? this.personal : this.nextOfKin;
      this.show(await this.api.editApplicantSection(d.account.id, key, data));
      this.message.set({ kind: 'success', text: `${key === 'personal' ? 'Personal details' : 'Next of kin'} saved.` });
    });
  }

  protected async pickPhoto(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    await this.run(async (d) => {
      const { avatarUrl } = await this.api.uploadApplicantAvatar(d.account.id, file);
      this.detail.set({ ...d, account: { ...d.account, avatarUrl } });
      this.message.set({ kind: 'success', text: 'Picture updated.' });
    });
  }

  protected async removePhoto() {
    if (!confirm('Remove this applicant’s profile picture?')) return;
    await this.run(async (d) => {
      await this.api.removeApplicantAvatar(d.account.id);
      this.detail.set({ ...d, account: { ...d.account, avatarUrl: null } });
      this.message.set({ kind: 'success', text: 'Picture removed.' });
    });
  }

  private async run(fn: (d: Detail) => Promise<void>) {
    const d = this.detail();
    if (!d) return;
    this.busy.set(true);
    this.issues.set({});
    try {
      await fn(d);
    } catch (err) {
      const issues = err instanceof HttpErrorResponse ? (err.error?.issues as { path: string; message: string }[] | undefined) : undefined;
      if (issues?.length) this.issues.set(Object.fromEntries(issues.map((i) => [i.path, i.message])));
      this.message.set({ kind: 'error', text: errorMessage(err) });
    } finally {
      this.busy.set(false);
    }
  }
}
