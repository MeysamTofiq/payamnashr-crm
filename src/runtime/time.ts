export function utcInstant(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match) throw new Error('An ISO instant with an explicit offset is required');
  const [, year, month, day, hour, minute, second, , offset] = match;
  const maxDay = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  if (Number(month) < 1 || Number(month) > 12 || Number(day) < 1 || Number(day) > maxDay ||
    Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59 || Number(year) < 1000)
    throw new Error('Invalid calendar instant');
  if (offset !== 'Z') {
    const hours = Number(offset?.slice(1, 3)); const minutes = Number(offset?.slice(4));
    if (hours > 14 || minutes > 59 || (hours === 14 && minutes !== 0)) throw new Error('Invalid UTC offset');
  }
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) throw new Error('Invalid instant');
  return parsed.toISOString();
}

export function jalaliDate(value: string, timeZone: string): string {
  return new Intl.DateTimeFormat('fa-IR-u-ca-persian-nu-arabext', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(utcInstant(value)));
}
