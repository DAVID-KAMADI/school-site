/** Turns a newsletter into an email: inline styles and tables, because mail programs ignore style sheets. */
import { htmlToText } from '../cms/blocks/rich-text.js';

/** Replaced with each person's own link just before sending. */
export const UNSUBSCRIBE_PLACEHOLDER = '%%UNSUBSCRIBE_URL%%';

export interface EmailBrand {
  institution: string;
  address: string;
  /** The website's address, without a trailing slash. */
  siteUrl: string;
  colors: { primary: string; action: string; accent: string; footer: string };
}

export interface NewsletterContent {
  id: number;
  subject: string;
  preheader: string;
  /** Already cleaned by sanitizeRichText. */
  content: string;
  cover: { url: string; alt: string } | null;
}

export const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const unescapeHtml = (s: string) =>
  s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_m, k: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' })[k]!);

/**
 * Links typed as "/apply" need the website's address in an email. Links to this website also get campaign
 * tags, so Web analytics counts the visits as coming from the newsletter.
 */
export function emailLink(href: string, siteUrl: string, newsletterId: number): string {
  const own = /^\/(?!\/)/.test(href) || href === siteUrl || href.startsWith(`${siteUrl}/`);
  if (!own) return href;
  const url = new URL(href, `${siteUrl}/`);
  if (!url.pathname.startsWith('/media/') && !url.searchParams.has('utm_source')) {
    url.searchParams.set('utm_source', 'newsletter');
    url.searchParams.set('utm_medium', 'email');
    url.searchParams.set('utm_campaign', `newsletter-${newsletterId}`);
  }
  return url.toString();
}

const withLinks = (html: string, siteUrl: string, id: number) =>
  html.replace(/(<a\b[^>]*?\shref=")([^"]*)(")/g, (_m, a: string, href: string, b: string) => a + escapeHtml(emailLink(unescapeHtml(href), siteUrl, id)) + b);

export function newsletterHtml(n: NewsletterContent, brand: EmailBrand): string {
  const { colors } = brand;
  const font = 'font-family:Arial,Helvetica,sans-serif;';
  const styles: Record<string, string> = {
    p: 'margin:0 0 16px;',
    h2: `margin:28px 0 10px;font-size:21px;line-height:1.3;color:${colors.primary};`,
    h3: `margin:22px 0 8px;font-size:18px;line-height:1.3;color:${colors.primary};`,
    h4: 'margin:18px 0 6px;font-size:16px;line-height:1.3;',
    ul: 'margin:0 0 16px;padding-left:24px;',
    ol: 'margin:0 0 16px;padding-left:24px;',
    li: 'margin:0 0 6px;',
    blockquote: `margin:0 0 16px;padding:4px 0 4px 16px;border-left:4px solid ${colors.accent};color:#475467;`,
    a: `color:${colors.action};`,
    table: 'border-collapse:collapse;margin:0 0 16px;',
    th: 'border:1px solid #d0d5dd;padding:8px;text-align:left;',
    td: 'border:1px solid #d0d5dd;padding:8px;',
  };
  const body = withLinks(n.content, brand.siteUrl, n.id).replace(/<([a-z][a-z0-9]*)(?=[\s>])/g, (m, tag: string) =>
    styles[tag] ? `<${tag} style="${styles[tag]}"` : m,
  );
  const name = escapeHtml(brand.institution);
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(n.subject)}</title></head>
<body style="margin:0;padding:0;background:#eef1f5;">
${n.preheader ? `<div style="display:none;max-height:0;overflow:hidden;">${escapeHtml(n.preheader)}</div>` : ''}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef1f5;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;">
<tr><td style="${font}background:${colors.primary};border-bottom:4px solid ${colors.accent};padding:20px 28px;font-size:18px;font-weight:bold;color:#ffffff;">${name}</td></tr>
${n.cover ? `<tr><td><img src="${escapeHtml(n.cover.url)}" alt="${escapeHtml(n.cover.alt)}" width="600" style="display:block;width:100%;height:auto;border:0;"></td></tr>` : ''}
<tr><td style="${font}padding:28px;font-size:16px;line-height:1.6;color:#1d2027;">
<h1 style="margin:0 0 18px;font-size:26px;line-height:1.25;color:${colors.primary};">${escapeHtml(n.subject)}</h1>
${body}
</td></tr>
<tr><td style="${font}background:${colors.footer};padding:20px 28px;font-size:13px;line-height:1.6;color:#dbe3f0;">
<strong style="color:#ffffff;">${name}</strong><br>
${brand.address ? `${escapeHtml(brand.address)}<br>` : ''}
You are receiving this because you subscribed on our website.<br>
<a href="${UNSUBSCRIBE_PLACEHOLDER}" style="color:#ffffff;">Unsubscribe</a> &nbsp;|&nbsp; <a href="${escapeHtml(brand.siteUrl)}" style="color:#ffffff;">Visit our website</a>
</td></tr>
</table>
</td></tr></table>
</body>
</html>`;
}

/** The plain-text version, for mail programs that do not show HTML (and it helps keep out of spam). */
export function newsletterText(n: NewsletterContent, brand: EmailBrand): string {
  const marked = withLinks(n.content, brand.siteUrl, n.id)
    .replace(/<a\b[^>]*?\shref="([^"]*)"[^>]*>(.*?)<\/a>/gs, (_m, href: string, label: string) => `${label} (${href})`)
    .replace(/<li\b[^>]*>/g, '- ')
    .replace(/<br\s*\/?>|<\/(?:li|tr)>/g, '\n')
    .replace(/<\/(?:p|h[1-6]|ul|ol|blockquote|table)>/g, '\n\n');
  const text = marked
    .split('\n')
    .map((line) => unescapeHtml(htmlToText(line)))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return [
    n.subject,
    text,
    `--\n${brand.institution}${brand.address ? `\n${brand.address}` : ''}\nYou are receiving this because you subscribed on our website.\nUnsubscribe: ${UNSUBSCRIBE_PLACEHOLDER}`,
  ].join('\n\n');
}
