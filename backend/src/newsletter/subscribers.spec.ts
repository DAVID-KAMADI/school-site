import { SubscribersService } from './subscribers.service.js';

const MINUTE = 60_000;

function setup(row: Record<string, unknown> | null) {
  const updates: Record<string, unknown>[] = [];
  const emails: { to: string; text: string; logged?: string }[] = [];
  const service = new SubscribersService(
    {
      findOneBy: async ({ email }: { email: string }) => (row?.email === email ? row : null),
      update: async (_id: number, values: Record<string, unknown>) => void updates.push(values),
    } as never,
    { findOneBy: async () => ({ value: 'Test Institute' }) } as never,
    {
      email: async (to: string, _subject: string, text: string, meta: { loggedText?: string }) =>
        void emails.push({ to, text, logged: meta.loggedText }),
    } as never,
  );
  return { service, updates, emails };
}

const token = 'a'.repeat(43);
const subscriber = { id: 1, email: 'jane@school.ac.ke', status: 'subscribed', token, leaveSentAt: null, leaveSends: 0 };

describe('unsubscribe links asked for on the website', () => {
  it('sends a subscriber their own link, and keeps it out of the message log', async () => {
    const { service, emails, updates } = setup(subscriber);
    expect(await service.sendLeaveLink(' Jane@School.ac.ke ')).toBe('sent');
    expect(emails[0].to).toBe('jane@school.ac.ke');
    expect(emails[0].text).toContain(`/newsletter/unsubscribe#${token}`);
    expect(emails[0].logged).not.toContain(token);
    // Nothing ends until the link is used.
    expect(updates).toEqual([{ leaveSentAt: expect.any(Date), leaveSends: 1 }]);
  });

  it('sends nothing to addresses that get no newsletter', async () => {
    for (const row of [null, { ...subscriber, status: 'pending' }, { ...subscriber, status: 'unsubscribed' }]) {
      const { service, emails } = setup(row);
      expect(await service.sendLeaveLink(subscriber.email)).toBe('skipped');
      expect(emails).toEqual([]);
    }
  });

  it('cannot be used to flood an inbox', async () => {
    const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE);
    const send = (leaveSentAt: Date, leaveSends: number) => setup({ ...subscriber, leaveSentAt, leaveSends }).service.sendLeaveLink(subscriber.email);
    expect(await send(ago(1), 1)).toBe('skipped');
    expect(await send(ago(10), 1)).toBe('sent');
    expect(await send(ago(10), 3)).toBe('skipped');
    expect(await send(ago(25 * 60), 3)).toBe('sent');
  });
});
