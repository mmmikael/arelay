/** The date (YYYY-MM-DD) and hour on the wall clock in a time zone. */
export function localTime(at: Date, timeZone: string): { date: string; hour: number } {
	const parts = Object.fromEntries(
		new Intl.DateTimeFormat('en-CA', {
			timeZone,
			year: 'numeric',
			month: '2-digit',
			day: '2-digit',
			hour: '2-digit',
			hourCycle: 'h23'
		})
			.formatToParts(at)
			.map(({ type, value }) => [type, value])
	);
	return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

export function isTimeZone(value: unknown): value is string {
	if (typeof value !== 'string' || !value || value.length > 64) return false;
	try {
		new Intl.DateTimeFormat('en', { timeZone: value });
		return true;
	} catch {
		return false;
	}
}

export function isDailyDue(input: {
	now: Date;
	hour: number;
	timeZone: string;
	lastDailyAt: Date | null;
}): boolean {
	const now = localTime(input.now, input.timeZone);
	if (now.hour < input.hour) return false;
	return !input.lastDailyAt || localTime(input.lastDailyAt, input.timeZone).date < now.date;
}
