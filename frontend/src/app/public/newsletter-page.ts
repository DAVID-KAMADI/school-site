import { isPlatformBrowser } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, ElementRef, Injector, PLATFORM_ID, afterNextRender, computed, inject, signal, type OnDestroy } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from '../core/api-url.interceptor';
import { AuthStore } from '../core/auth';
import { SiteStore } from '../core/site';
import { loadAnime, motionAllowed, splashCovering, splashLeaves } from '../shared/motion';

type Anime = typeof import('../shared/anime');
type Status = 'pending' | 'subscribed' | 'unsubscribed';
/** form: asks for the address, to email it a link. sent: that link is on its way. ask: a link was opened. */
type State = 'checking' | 'form' | 'sent' | 'ask' | 'subscribed' | 'unsubscribed' | 'invalid';

/** Twinkling dots around the scene: x, y and size in the scene's coordinates (same sky as the 404 page). */
const SPARKS: [number, number, number][] = [
  [70, 60, 3], [560, 48, 2.5], [600, 230, 3], [40, 240, 2], [470, 18, 2], [150, 286, 2.5], [330, 8, 2],
];

/**
 * /newsletter/confirm#<token> and /newsletter/unsubscribe#<token>: the links in newsletter emails.
 * Both ask for a click first, because some mail programs open every link in an email to check it.
 * /newsletter/unsubscribe without a link (from the footer) asks for the address and emails it one.
 *
 * The scene is a sibling of the 404 page: the same sky and paper aeroplane, around an envelope that acts out
 * what happened. Subscribing opens it and the letter pops out; unsubscribing tucks the letter away, seals the
 * envelope and sends the aeroplane off. The stylesheet draws each finished state, and Anime.js only moves between
 * them, so the page is complete without movement (less motion asked for, or animations switched off).
 */
@Component({
  selector: 'app-newsletter-page',
  imports: [RouterLink],
  template: `
    <section class="nl container" [class.nl--waiting]="waiting()">
      <div class="nl__scene" [class.nl__scene--open]="open()" [class.nl__scene--done]="done()" [class.nl__scene--gone]="state() === 'unsubscribed'" aria-hidden="true">
        <svg class="nl__sky" viewBox="0 0 640 300" focusable="false">
          <path class="nl__route" d="M320,30 C540,30 640,120 580,200 C520,285 120,285 60,200 C0,120 100,30 320,30 Z" />
          @for (s of sparks; track $index) {
            <circle class="nl__spark" [attr.cx]="s[0]" [attr.cy]="s[1]" [attr.r]="s[2]" />
          }
          @for (b of burst; track $index) {
            <circle class="nl__burst" cx="320" cy="130" [attr.r]="b" />
          }
          <g class="nl__exit">
            <g class="nl__plane" transform="translate(120 58) rotate(-22)">
              <path class="nl__plane-body" d="M16,0 L-13,-10 L-6,0 L-13,10 Z" />
              <path class="nl__plane-fold" d="M16,0 L-6,0 L-9,6" />
            </g>
          </g>
        </svg>

        <div class="nl__slot">
          <div class="nl__float">
            <div class="nl__drag">
              <svg class="nl__envelope" viewBox="210 30 220 220" focusable="false">
                <path class="nl__flap nl__flap--open" d="M224,112 L320,38 L416,112 Z" />
                <rect class="nl__back" x="222" y="110" width="196" height="130" rx="10" />
                <g class="nl__letter">
                  <rect class="nl__paper" x="242" y="120" width="156" height="112" rx="6" />
                  <path class="nl__headline" d="M258,140 H330" />
                  <path class="nl__line" d="M258,158 H382 M258,172 H382 M258,186 H350" />
                  <g class="nl__badge">
                    <circle cx="384" cy="126" r="17" />
                    <path d="M376,126 L382,132 L392,120" />
                  </g>
                </g>
                <path class="nl__pocket" d="M222,120 L320,190 L418,120 V230 A10,10 0 0 1 408,240 H232 A10,10 0 0 1 222,230 Z" />
                <path class="nl__crease" d="M226,236 L296,173 M414,236 L344,173" />
                <path class="nl__flap nl__flap--closed" d="M225,113 V116 L320,198 L415,116 V113 Z" />
                <g class="nl__seal">
                  <circle cx="320" cy="180" r="21" />
                  <path d="M310,180 L317,187 L330,173" />
                </g>
              </svg>
            </div>
          </div>
        </div>
      </div>

      <div class="nl__copy">
        <p class="nl__eyebrow eyebrow">Newsletter</p>
        <h1 class="nl__title" tabindex="-1">{{ heading() }}</h1>
        @if (error()) {
          <p class="nl__item nl__error form-error" role="alert">{{ error() }}</p>
        }
        @switch (state()) {
          @case ('form') {
            <p class="nl__item nl__text">Enter the address that gets our newsletter. We will email it a link that ends the subscription.</p>
            <form class="nl__item nl__form" novalidate (submit)="requestLink($event, address.value)">
              <label class="visually-hidden" for="nl-address">Email address</label>
              <input
                #address
                id="nl-address"
                type="email"
                name="email"
                autocomplete="email"
                maxlength="191"
                required
                placeholder="Email address"
                [attr.aria-invalid]="error() ? true : null"
              />
              <button class="btn btn--primary btn--lg" type="submit" [disabled]="busy()">{{ busy() ? 'Please wait…' : 'Email me the link' }}</button>
            </form>
          }
          @case ('sent') {
            <p class="nl__item nl__text">
              If <strong>{{ email() }}</strong> gets our newsletter, a link is on its way to it. Open the link to unsubscribe.
              It can take a few minutes, and may land in your spam folder.
            </p>
            <div class="nl__item nl__buttons button-row">
              <a class="btn btn--primary btn--lg" [routerLink]="site.localize('/')">Go to the home page</a>
              <button class="btn btn--outline btn--lg" type="button" (click)="show('form', true)">Use another address</button>
            </div>
          }
          @case ('ask') {
            @if (confirming) {
              <p class="nl__item nl__text">Send our newsletter to <strong>{{ email() }}</strong>?</p>
            } @else {
              <p class="nl__item nl__text">Stop sending our newsletter to <strong>{{ email() }}</strong>?</p>
            }
            <div class="nl__item nl__buttons button-row">
              <button class="btn btn--primary btn--lg" type="button" [disabled]="busy()" (click)="go()">
                {{ busy() ? 'Please wait…' : confirming ? 'Yes, subscribe me' : 'Yes, unsubscribe me' }}
              </button>
              <a class="btn btn--outline btn--lg" [routerLink]="site.localize('/')">{{ confirming ? 'Not now' : 'Keep my subscription' }}</a>
            </div>
          }
          @case ('subscribed') {
            <p class="nl__item nl__text">Our next newsletter will come to <strong>{{ email() }}</strong>.</p>
          }
          @case ('unsubscribed') {
            <p class="nl__item nl__text">
              We will not send any more newsletters to <strong>{{ email() }}</strong>. If you change your mind, you can sign up again
              on our website.
            </p>
          }
        }
        @if (done() || state() === 'invalid') {
          <div class="nl__item nl__buttons button-row">
            <a class="btn btn--primary btn--lg" [routerLink]="site.localize('/')">Go to the home page</a>
          </div>
        }
      </div>
    </section>
  `,
  styles: `
    :host { display: block; overflow: hidden; }
    .nl { padding-block: clamp(2rem, 6vw, 4.5rem) var(--section-space); text-align: center; }
    /* Until Anime.js has arrived and set the starting positions, so nothing shows and then jumps. */
    .nl--waiting { visibility: hidden; }

    .nl__scene { position: relative; width: min(640px, 100%); margin: 0 auto; aspect-ratio: 640 / 300; }
    .nl__sky { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
    .nl__route { fill: none; stroke: var(--primary); stroke-opacity: 0.18; stroke-width: 2; stroke-dasharray: 2 9; stroke-linecap: round; }
    .nl__spark { fill: var(--accent); opacity: 0.55; transform-box: fill-box; transform-origin: center; }
    .nl__burst { fill: var(--accent); opacity: 0; }
    .nl__burst:nth-of-type(even) { fill: var(--primary); }
    .nl__plane { transform-box: view-box; transform-origin: 0 0; }
    .nl__plane-body { fill: #fff; stroke: var(--primary); stroke-width: 2; stroke-linejoin: round; }
    .nl__plane-fold { fill: none; stroke: var(--primary); stroke-width: 1.5; stroke-linejoin: round; stroke-linecap: round; }

    /* The envelope svg is a 220 x 220 window onto the sky's coordinates, starting at 210, 30. */
    .nl__slot { position: absolute; left: 32.8125%; top: 10%; width: 34.375%; }
    .nl__drag { touch-action: none; user-select: none; -webkit-user-select: none; }
    .nl__envelope { display: block; width: 100%; height: auto; overflow: visible; filter: drop-shadow(0 0.6rem 1rem color-mix(in srgb, var(--primary-deep) 18%, transparent)); }
    .nl__envelope * { transform-box: view-box; }
    .nl__back { fill: var(--primary-deep); }
    .nl__pocket { fill: var(--primary); }
    .nl__crease { fill: none; stroke: #fff; stroke-opacity: 0.25; stroke-width: 2; stroke-linecap: round; }
    .nl__flap { transform-origin: 320px 112px; stroke-width: 6; stroke-linejoin: round; }
    .nl__flap--open { fill: var(--primary-deep); stroke: var(--primary-deep); transform: scaleY(0); }
    .nl__flap--closed { fill: color-mix(in srgb, var(--primary) 84%, #fff); stroke: color-mix(in srgb, var(--primary) 84%, #fff); }
    .nl__paper { fill: #fff; stroke: var(--line); stroke-width: 1.5; }
    .nl__headline { stroke: var(--accent); stroke-width: 7; stroke-linecap: round; }
    .nl__line { fill: none; stroke: var(--primary); stroke-opacity: 0.25; stroke-width: 4; stroke-linecap: round; }
    .nl__badge { transform-origin: 384px 126px; transform: scale(0); }
    .nl__badge circle { fill: var(--success); }
    .nl__seal { transform-origin: 320px 180px; transform: scale(0); }
    .nl__seal circle { fill: var(--accent); }
    .nl__badge path, .nl__seal path { fill: none; stroke: #fff; stroke-width: 4; stroke-linecap: round; stroke-linejoin: round; }
    .nl__seal path { stroke: var(--on-accent); }

    .nl__scene--open .nl__flap--open { transform: none; }
    .nl__scene--open .nl__flap--closed { transform: scaleY(0); }
    .nl__scene--open .nl__letter { transform: translateY(-62px); }
    .nl__scene--open.nl__scene--done .nl__badge { transform: none; }
    .nl__scene--gone .nl__seal { transform: none; }
    .nl__scene--gone .nl__exit, .nl__scene--gone .nl__route { opacity: 0; }

    .nl__copy { max-width: 38rem; margin: clamp(1rem, 3vw, 2rem) auto 0; }
    .nl__eyebrow { margin-bottom: 0.5rem; }
    .nl__title { margin: 0 0 0.75rem; outline: none; }
    .nl__text { margin: 0 auto 1.75rem; color: var(--muted); font-size: 1.125rem; max-width: 46ch; }
    .nl__text strong { color: var(--ink); overflow-wrap: anywhere; }
    .nl__buttons { justify-content: center; }
    .nl__error { max-width: 32rem; margin: 0 auto 1.25rem; color: #7a1a12; background: #fdf0ef; border: 1px solid #f2c4bf; padding: 0.75rem 1rem; border-radius: var(--radius-sm); }
    .nl__form { display: flex; flex-wrap: wrap; gap: 0.6rem; max-width: 32rem; margin: 0 auto; }
    .nl__form input { flex: 1 1 15rem; min-width: 0; min-height: 3.1rem; padding: 0.6rem 0.95rem; border: 1px solid #c4ccd8; border-radius: var(--radius-sm); background: #fff; color: var(--ink); font: inherit; }
    .nl__form input:focus { outline: 3px solid color-mix(in srgb, var(--action) 25%, transparent); border-color: var(--action); }
    .nl__form input[aria-invalid] { border-color: var(--danger); }
    .nl__form .btn { flex: 1 0 auto; }
    .btn:disabled { opacity: 0.6; cursor: not-allowed; transform: none; }
  `,
})
export class NewsletterPage implements OnDestroy {
  protected readonly site = inject(SiteStore);
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthStore);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly confirming = inject(ActivatedRoute).snapshot.data['mode'] === 'confirm';

  protected readonly sparks = SPARKS;
  /** Sizes of the dots that fly out when someone subscribes. */
  protected readonly burst = Array.from({ length: 14 }, (_, i) => 3 + (i % 3) * 1.5);

  protected readonly state = signal<State>('checking');
  protected readonly email = signal('');
  protected readonly error = signal('');
  protected readonly busy = signal(false);
  protected readonly waiting = signal(false);

  protected readonly done = computed(() => this.state() === 'subscribed' || this.state() === 'unsubscribed');
  /** Someone subscribed has a letter coming out of the envelope; otherwise it is shut. */
  protected readonly open = computed(() => (this.confirming ? this.state() === 'subscribed' : this.state() !== 'unsubscribed'));
  protected readonly heading = computed(() => {
    switch (this.state()) {
      case 'checking':
        return 'Checking your link…';
      case 'form':
        return 'Unsubscribe from our newsletter';
      case 'sent':
        return 'Check your email';
      case 'ask':
        return this.confirming ? 'Confirm your subscription' : 'Leaving our newsletter?';
      case 'subscribed':
        return 'You are subscribed';
      case 'unsubscribed':
        return 'You are unsubscribed';
      case 'invalid':
        return 'This link does not work';
    }
  });

  private token = '';
  private anime: Anime | null = null;
  private flight: { speed: number } | null = null;
  private readonly cleanups: (() => void)[] = [];
  /** Ends the wording's entrance at once and leaves the page as Angular rendered it. */
  private settleCopy = () => {};
  private settleScene = () => {};
  private destroyed = false;

  constructor() {
    inject(Title).setTitle(`Newsletter | ${this.site.institutionName()}`);
    inject(Meta).updateTag({ name: 'robots', content: 'noindex' });
    if (!isPlatformBrowser(inject(PLATFORM_ID))) return;
    this.token = location.hash.replace(/^#/, '');
    // Out of the address bar and history, so it is not left on a shared computer.
    history.replaceState(history.state, '', location.pathname);
    if (motionAllowed(this.site)) {
      this.waiting.set(true);
      afterNextRender(() => void this.start());
    }
    void this.check();
  }

  private post<T>(action: string, body: object = { token: this.token }) {
    return firstValueFrom(this.http.post<T>(`/api/v1/public/newsletter/${action}`, body));
  }

  private async check() {
    if (!this.token) {
      if (this.confirming) return this.fail('This page needs the link from the email. Open the email and use its link again.');
      return this.show('form');
    }
    try {
      await this.auth.ensureCsrf();
      const r = await this.post<{ valid: boolean; email?: string; status?: Status }>('check');
      if (!r.valid)
        return this.fail(
          this.confirming
            ? 'It is not valid any more. To get our newsletter, sign up again on our website.'
            : 'That link is not valid any more. Enter your address to get a new one.',
        );
      this.email.set(r.email ?? '');
      if (this.confirming && r.status === 'unsubscribed')
        return this.fail('You have unsubscribed since this email was sent. To get our newsletter again, sign up on our website.');
      const already = this.confirming ? r.status === 'subscribed' : r.status === 'unsubscribed';
      this.show(already ? (r.status as 'subscribed' | 'unsubscribed') : 'ask');
    } catch (err) {
      this.error.set(errorMessage(err));
      this.show('invalid');
    }
  }

  /** A link that no longer works: someone who wants to leave can still ask for a new one. */
  private fail(message: string) {
    this.error.set(message);
    this.show(this.confirming ? 'invalid' : 'form');
  }

  protected async go() {
    if (this.busy()) return;
    await this.attempt(async () => {
      await this.post(this.confirming ? 'confirm' : 'unsubscribe');
      this.show(this.confirming ? 'subscribed' : 'unsubscribed', true);
      this.act(this.confirming ? 'unfold' : 'seal');
    });
  }

  protected async requestLink(event: Event, address: string) {
    event.preventDefault();
    if (this.busy()) return;
    await this.attempt(async () => {
      const email = address.trim();
      await this.post('leave', { email });
      this.email.set(email);
      this.show('sent', true);
      this.act('send');
    });
  }

  private async attempt(work: () => Promise<void>) {
    this.busy.set(true);
    this.error.set('');
    try {
      await this.auth.ensureCsrf();
      await work();
    } catch (err) {
      this.error.set(errorMessage(err));
      this.act('refuse');
    } finally {
      this.busy.set(false);
    }
  }

  /** Changes what the page says. After a click the heading gets the focus, since the button that had it is gone. */
  protected show(state: State, focus = false) {
    if (this.destroyed) return;
    if (focus) this.error.set('');
    this.settleCopy();
    this.state.set(state);
    this.afterRender(() => {
      if (this.anime && !this.waiting()) this.enterCopy(this.anime);
      if (focus) this.all('.nl__title')[0].focus({ preventScroll: true });
    });
  }

  private act(scene: 'unfold' | 'seal' | 'send' | 'refuse') {
    this.afterRender(() => {
      if (!this.anime) return;
      this.settleScene();
      this[scene](this.anime);
    });
  }

  private afterRender(work: () => void) {
    afterNextRender(() => !this.destroyed && work(), { injector: this.injector });
  }

  private all<T extends Element = HTMLElement>(selector: string) {
    return [...this.host.nativeElement.querySelectorAll<T>(selector)];
  }

  // Movement

  private async start() {
    try {
      this.anime = await loadAnime();
    } catch {
      this.waiting.set(false);
      return;
    }
    if (this.destroyed) return;
    const covered = splashCovering();
    this.ambient(this.anime);
    this.draggable(this.anime);
    const scene = this.enterScene(this.anime);
    this.waiting.set(false);
    if (covered) await splashLeaves();
    if (this.destroyed) return;
    scene.play();
    this.settleCopy();
    this.enterCopy(this.anime);
  }

  /** The loops: the aeroplane circling, the envelope bobbing, dots twinkling. */
  private ambient(anime: Anime) {
    const [route] = this.all<SVGPathElement>('.nl__route');
    const [plane] = this.all<SVGGElement>('.nl__plane');
    plane.removeAttribute('transform');
    const flight = anime.animate(plane, { ...anime.createMotionPath(route), duration: 11000, ease: 'linear', loop: true });
    const dashes = anime.animate(route, { strokeDashoffset: [0, -22], duration: 1400, ease: 'linear', loop: true });
    const bob = anime.animate(this.all('.nl__float'), { translateY: ['-6px', '6px'], duration: 2200, ease: 'inOut(2)', alternate: true, loop: true });
    const sparks = anime.animate(this.all('.nl__spark'), {
      scale: [0.4, 1.4],
      opacity: [0.15, 0.8],
      duration: () => 900 + Math.random() * 900,
      delay: anime.stagger(260, { from: 'random' }),
      ease: 'inOut(2)',
      alternate: true,
      loop: true,
    });
    this.flight = flight;
    this.cleanups.push(() => [flight, dashes, bob, sparks].forEach((a) => a.revert()));
  }

  /** The envelope can be pulled a little way and springs back, like the numbers on the 404 page. */
  private draggable(anime: Anime) {
    const [el] = this.all('.nl__drag');
    const d = anime.createDraggable(el, {
      container: [0, 0, 0, 0],
      containerFriction: 0.55,
      releaseStiffness: 180,
      releaseDamping: 9,
      onGrab: () => anime.animate(el, { scale: 1.06, duration: 200, ease: 'out(3)' }),
      onRelease: () => anime.animate(el, { scale: 1, duration: 500, ease: 'outElastic(1, .5)' }),
    });
    this.cleanups.push(() => d.revert());
  }

  /** A timeline that leaves no inline styles behind, so the stylesheet's finished state shows. */
  private scene(anime: Anime, parts: Element[], autoplay = true) {
    const tl = anime.createTimeline({ autoplay, defaults: { ease: 'out(3)' }, onComplete: () => finish() });
    const finish = () => {
      tl.pause();
      for (const el of parts as (HTMLElement | SVGElement)[]) {
        el.style.removeProperty('opacity');
        el.style.removeProperty('transform');
      }
    };
    this.settleScene = finish;
    return tl;
  }

  /** The envelope drops in on a spring. */
  private enterScene(anime: Anime) {
    const slot = this.all('.nl__slot');
    anime.set(slot, { opacity: 0, translateY: '-140px', rotate: -14 });
    return this.scene(anime, slot, false)
      .add(slot, {
        opacity: { to: 1, duration: 250, ease: 'linear' },
        translateY: { to: '0px', ease: anime.spring({ stiffness: 140, damping: 11 }) },
        rotate: { to: 0, duration: 900, ease: 'outElastic(1, .6)' },
      });
  }

  /** The heading rises letter by letter, then the rest follows. */
  private enterCopy(anime: Anime) {
    const [title] = this.all('.nl__title');
    const rest = this.all('.nl__item');
    const original = [...title.childNodes];
    const split = anime.splitText(title, { chars: true, words: true });
    const chars = split.chars as HTMLElement[];
    anime.set(chars, { opacity: 0, translateY: '0.6em', rotate: '8deg' });
    if (rest.length) anime.set(rest, { opacity: 0, translateY: '18px' });
    const tl = anime.createTimeline({ defaults: { ease: 'out(3)' }, onComplete: () => this.settleCopy() });
    this.settleCopy = () => {
      this.settleCopy = () => {};
      tl.pause();
      for (const el of rest) {
        el.style.removeProperty('opacity');
        el.style.removeProperty('transform');
      }
      // Angular's own text node goes back, so it can change the heading again.
      split.revert();
      title.replaceChildren(...original);
    };
    tl.add(chars, { opacity: 1, translateY: '0em', rotate: '0deg', duration: 600, delay: anime.stagger(18) });
    if (rest.length) tl.add(rest, { opacity: 1, translateY: '0px', duration: 550, delay: anime.stagger(80) }, 220);
  }

  /** Subscribed: the flap lifts, the letter springs out, gets its tick, and dots fly. */
  private unfold(anime: Anime) {
    const [shut] = this.all('.nl__flap--closed');
    const [lifted] = this.all('.nl__flap--open');
    const [letter] = this.all('.nl__letter');
    const [badge] = this.all('.nl__badge');
    const burst = this.all('.nl__burst');
    anime.set(shut, { scaleY: 1 });
    anime.set(lifted, { scaleY: 0 });
    anime.set(letter, { translateY: '0px' });
    anime.set(badge, { scale: 0, rotate: -60 });
    this.scene(anime, [shut, lifted, letter, badge, ...burst])
      .add(shut, { scaleY: 0, duration: 260, ease: 'in(2)' })
      .add(lifted, { scaleY: 1, duration: 320, ease: 'out(3)' })
      .add(letter, { translateY: '-62px', ease: anime.spring({ stiffness: 150, damping: 10 }) }, '<<+=120')
      .add(badge, { scale: 1, rotate: 0, duration: 900, ease: 'outElastic(1, .5)' }, 900)
      .add(
        burst,
        {
          opacity: [{ to: 1, duration: 80 }, { to: 0, duration: 820, ease: 'in(2)' }],
          translateX: (_: unknown, i = 0) => [0, Math.cos((i / burst.length) * Math.PI * 2) * (130 + (i % 3) * 40)],
          translateY: (_: unknown, i = 0) => [0, Math.sin((i / burst.length) * Math.PI * 2) * (90 + (i % 3) * 25)],
          duration: 900,
        },
        720,
      );
  }

  /** Unsubscribed: the letter goes back in, the flap folds down, the seal lands, and the aeroplane leaves. */
  private seal(anime: Anime) {
    const [shut] = this.all('.nl__flap--closed');
    const [lifted] = this.all('.nl__flap--open');
    const [letter] = this.all('.nl__letter');
    const [seal] = this.all('.nl__seal');
    const [slot] = this.all('.nl__slot');
    const [exit] = this.all('.nl__exit');
    const [route] = this.all('.nl__route');
    anime.set(shut, { scaleY: 0 });
    anime.set(lifted, { scaleY: 1 });
    anime.set(letter, { translateY: '-62px' });
    anime.set(seal, { scale: 0, rotate: -40 });
    anime.set([exit, route], { opacity: 1 });
    this.scene(anime, [shut, lifted, letter, seal, slot, exit, route])
      .add(letter, { translateY: [{ to: '-74px', duration: 220 }, { to: '0px', duration: 480, ease: 'in(3)' }] })
      .add(lifted, { scaleY: 0, duration: 240, ease: 'in(2)' })
      .add(shut, { scaleY: 1, duration: 420, ease: 'outBounce' })
      .add(seal, { scale: [2.4, 1], rotate: 0, duration: 420, ease: 'in(3)' }, '+=60')
      // The envelope gives a little under the stamp.
      .add(slot, { translateY: [{ to: '8px', duration: 90 }, { to: '0px', duration: 600, ease: 'outElastic(1, .4)' }] })
      .add(exit, { translateX: '260px', translateY: '-320px', duration: 1500, ease: 'in(2)' }, 500)
      .add(exit, { opacity: 0, duration: 400, ease: 'linear' }, 1600)
      .add(route, { opacity: 0, duration: 900, ease: 'linear' }, 1000);
  }

  /** The link is on its way: the envelope hops and the aeroplane races off, then settles down. */
  private send(anime: Anime) {
    const [slot] = this.all('.nl__slot');
    this.scene(anime, [slot]).add(slot, {
      translateY: [{ to: '-22px', duration: 220 }, { to: '0px', duration: 700, ease: 'outBounce' }],
      rotate: [{ to: 5, duration: 220 }, { to: 0, duration: 700, ease: 'outElastic(1, .5)' }],
    });
    const { flight } = this;
    if (!flight) return;
    const pace = { speed: 7 };
    const slow = anime.animate(pace, { speed: 1, duration: 2600, ease: 'out(2)', onUpdate: () => (flight.speed = pace.speed) });
    this.cleanups.push(() => slow.pause());
  }

  /** Something went wrong: the envelope shakes its head. */
  private refuse(anime: Anime) {
    const [slot] = this.all('.nl__slot');
    this.scene(anime, [slot]).add(slot, {
      translateX: ['-12px', '10px', '-7px', '4px', '0px'].map((to) => ({ to, duration: 80, ease: 'inOut(2)' })),
    });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.settleCopy();
    this.settleScene();
    this.cleanups.splice(0).forEach((fn) => fn());
  }
}
