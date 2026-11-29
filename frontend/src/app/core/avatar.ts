import { ChangeDetectionStrategy, Component, computed, effect, input, signal } from '@angular/core';

/** A round profile picture, or the person's initials on a colour picked from their name. */
@Component({
  selector: 'app-avatar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (url() && !failed()) {
      <img [src]="url()" [alt]="alt()" (error)="failed.set(true)" loading="lazy" decoding="async" />
    } @else {
      <span class="initials" [style.background]="colour()" [attr.aria-label]="alt() || null" [attr.role]="alt() ? 'img' : null">{{ initials() }}</span>
    }
  `,
  styles: `
    :host { display: inline-block; flex: none; width: var(--size, 2.5rem); height: var(--size, 2.5rem); border-radius: 50%; overflow: hidden; line-height: 0; }
    img, .initials { width: 100%; height: 100%; }
    img { object-fit: cover; display: block; }
    .initials { display: grid; place-items: center; color: #fff; font-weight: 700; font-size: calc(var(--size, 2.5rem) * 0.38); line-height: 1; letter-spacing: 0.02em; user-select: none; }
  `,
  host: { '[style.--size]': 'size()' },
})
export class Avatar {
  readonly name = input('');
  readonly url = input<string | null | undefined>(null);
  readonly size = input('2.5rem');
  /** Text for screen readers; leave empty when the name is shown next to it. */
  readonly alt = input('');
  protected readonly failed = signal(false);

  protected readonly initials = computed(() => {
    const parts = this.name().trim().split(/\s+/).filter(Boolean);
    return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
  });

  protected readonly colour = computed(() => {
    const hues = [214, 262, 190, 152, 24, 340, 232, 170];
    let h = 0;
    for (const c of this.name()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    const hue = hues[h % hues.length];
    return `linear-gradient(135deg, hsl(${hue} 70% 42%), hsl(${(hue + 30) % 360} 65% 32%))`;
  });

  constructor() {
    // A new picture URL gets another chance to load.
    effect(() => {
      this.url();
      this.failed.set(false);
    });
  }
}
