import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthStore } from './auth';

export interface MyProfile {
  id: number;
  fullName: string;
  email: string;
  phone: string | null;
  accountType: 'staff' | 'applicant';
  avatarUrl: string | null;
  createdAt: string;
  lastLoginAt: string | null;
  passwordChangedAt: string | null;
  twoFactorEnabled: boolean;
  /** Applicants who have submitted: name and email are changed by the admissions office. */
  detailsLocked: boolean;
}

export interface SignedInDevice {
  id: string;
  current: boolean;
  device: string;
  ipAddress: string | null;
  signedInAt: string;
  lastSeenAt: string;
}

/** "My profile" for anyone signed in (staff and applicants): details, picture, devices. */
@Injectable({ providedIn: 'root' })
export class AccountApi {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthStore);

  profile = () => firstValueFrom(this.http.get<MyProfile>('/api/v1/account/profile'));

  async update(changes: { fullName?: string; email?: string; phone?: string; currentPassword?: string }) {
    const p = await firstValueFrom(this.http.patch<MyProfile>('/api/v1/account/profile', changes));
    await this.auth.refresh(); // the name in the header
    return p;
  }

  async uploadAvatar(file: File) {
    const form = new FormData();
    form.append('file', file);
    const r = await firstValueFrom(this.http.post<{ avatarUrl: string | null }>('/api/v1/account/avatar', form));
    await this.auth.refresh();
    return r.avatarUrl;
  }

  async removeAvatar() {
    await firstValueFrom(this.http.delete('/api/v1/account/avatar'));
    await this.auth.refresh();
  }

  sessions = () => firstValueFrom(this.http.get<SignedInDevice[]>('/api/v1/account/sessions'));
  endSession = (id: string) => firstValueFrom(this.http.delete(`/api/v1/account/sessions/${encodeURIComponent(id)}`));
}

/** 0–4 and a word, for the strength bar under a new password (the server has the final say). */
export function passwordStrength(pw: string): { score: number; label: string } {
  if (!pw) return { score: 0, label: '' };
  let score = 0;
  if (pw.length >= 12) score++;
  if (pw.length >= 16) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/\d/.test(pw) || /[^A-Za-z0-9]/.test(pw)) score++;
  if (/^(.)\1+$/.test(pw) || /^(password|123456|qwerty)/i.test(pw)) score = 0;
  if (pw.length < 12) score = Math.min(score, 1);
  return { score, label: ['Too short', 'Weak', 'Fair', 'Good', 'Strong'][score] };
}
