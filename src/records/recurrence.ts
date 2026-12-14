import { Temporal } from '@js-temporal/polyfill';
import { z } from 'zod';
import { ApplicationError } from '../runtime/http';
import { invalidInput } from '../identity/service';

const localStart = z.string().regex(/^[1-9]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}$/);
const timezone = z.string().max(100).regex(/^(UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+)$/).refine((timeZone) => {
  try { new Intl.DateTimeFormat('en', { timeZone }); return true; } catch { return false; }
});
const title = z.string().trim().min(1).max(160);
export const scheduleSchema = z.object({ title, localStart, timezone, frequency: z.enum(['once', 'daily', 'weekly']),
  count: z.number().int().min(1).max(52) }).strict().refine((value) => (value.frequency === 'once') === (value.count === 1));
export type Schedule = z.infer<typeof scheduleSchema>;
export const createActivity = z.object({ kind: z.enum(['task', 'event']), schedule: scheduleSchema }).strict();
const version = z.number().int().positive(), occurrenceId = z.uuid();
export const changeActivity = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('series'), version, schedule: scheduleSchema }).strict(),
  z.object({ scope: z.literal('occurrence'), version, occurrenceId, title, localStart, timezone }).strict(),
  z.object({ scope: z.literal('completion'), version, occurrenceId, completed: z.boolean() }).strict(),
]);

export function expandSchedule(schedule: Schedule) {
  try {
    const origin = Temporal.PlainDateTime.from(schedule.localStart);
    return Array.from({ length: schedule.count }, (_, index) => {
      const local = origin.add({ days: index * (schedule.frequency === 'weekly' ? 7 : 1) });
      if (local.year > 9999) invalidInput();
      const instant = local.toZonedDateTime(schedule.timezone, { disambiguation: 'reject' });
      return { title: schedule.title, timezone: schedule.timezone, localStart: local.toString({ smallestUnit: 'minute' }), startsAt: new Date(instant.epochMilliseconds) };
    });
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new ApplicationError('INVALID_LOCAL_TIME', 400, 'تاریخ یا ساعت یکی از رخدادها در این منطقه زمانی نامعتبر یا مبهم است. ساعت دیگری انتخاب کنید.');
  }
}
