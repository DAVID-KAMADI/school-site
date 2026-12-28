import type { MediaView } from '../cms/media/media.service.js';
import { isServerProblem } from '../messaging/providers.js';
import { type EmailBrand, emailLink, newsletterHtml, newsletterText, UNSUBSCRIBE_PLACEHOLDER } from './newsletter-email.js';
import { coverUrl } from './newsletters.service.js';

const SITE = 'https://www.school.ac.ke';
const brand: EmailBrand = {
  institution: 'Training & Skills Institute',
  address: 'Nairobi',
  siteUrl: SITE,
  colors: { primary: '#0033a0', action: '#0345bf', accent: '#ef6d00', footer: '#001a5c' },
};
const newsletter = {
  id: 7,
  subject: 'News <January>',
  preheader: '',
  content: '<h2>Open day</h2><p>Come &amp; see. <a href="/apply">Apply</a></p><ul><li>One</li><li>Two</li></ul>',
  cover: null,
};

describe('newsletter links', () => {
  const tags = 'utm_source=newsletter&utm_medium=email&utm_campaign=newsletter-7';

  it('gives links to this site a full address and campaign tags', () => {
    expect(emailLink('/apply', SITE, 7)).toBe(`${SITE}/apply?${tags}`);
    expect(emailLink(`${SITE}/fees?x=1#top`, SITE, 7)).toBe(`${SITE}/fees?x=1&${tags}#top`);
  });

  it('leaves files untagged and other links alone', () => {
    expect(emailLink('/media/a.pdf', SITE, 7)).toBe(`${SITE}/media/a.pdf`);
    for (const href of ['https://other.org/a', `${SITE}.evil.com/a`, '//other.org', 'mailto:a@b.co', 'tel:+254700000000'])
      expect(emailLink(href, SITE, 7)).toBe(href);
  });
});

describe('newsletter email', () => {
  it('escapes the subject and always has an unsubscribe link', () => {
    const html = newsletterHtml(newsletter, brand);
    expect(html).toContain('News &lt;January&gt;');
    expect(html).toContain('Training &amp; Skills Institute');
    expect(html).toContain(`href="${UNSUBSCRIBE_PLACEHOLDER}"`);
  });

  it('has a readable plain-text version', () => {
    const text = newsletterText(newsletter, brand);
    expect(text).toContain('Open day\n\nCome & see. Apply (https://www.school.ac.ke/apply?');
    expect(text).toContain('- One\n- Two');
    expect(text).toContain(`Unsubscribe: ${UNSUBSCRIBE_PLACEHOLDER}`);
  });

  it('uses a small original picture, or the nearest version of a large one', () => {
    const image = { url: '/media/o.jpg', mimeType: 'image/jpeg', sizeBytes: 200_000, srcset: [{ url: '/media/s.webp', width: 480 }, { url: '/media/m.webp', width: 1024 }] } as MediaView;
    expect(coverUrl(image)).toBe('/media/o.jpg');
    expect(coverUrl({ ...image, sizeBytes: 5_000_000 })).toBe('/media/m.webp');
  });
});

describe('mail server problems', () => {
  const error = (message: string, extra: object = {}) => Object.assign(new Error(message), extra);

  it('stops for problems every email would have', () => {
    expect(isServerProblem(error('x', { code: 'EAUTH' }))).toBe(true);
    expect(isServerProblem(error('550-5.4.5 Daily user sending limit exceeded', { code: 'EMESSAGE', responseCode: 550 }))).toBe(true);
  });

  it('carries on when only one address is refused', () => {
    expect(isServerProblem(error('550 5.1.1 no such user', { code: 'EENVELOPE', responseCode: 550 }))).toBe(false);
    expect(isServerProblem(error('552 5.2.2 mailbox over quota', { code: 'EENVELOPE', responseCode: 552 }))).toBe(false);
  });
});
