const pad = (value: number): string => String(value).padStart(2, "0");

function clock(time: number): string {
	const date = new Date(time);
	return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 本机时区；不是今年才带年份。 */
export function pointText(time: number, now: number): string {
	const date = new Date(time);
	const year = date.getFullYear();
	const prefix = year === new Date(now).getFullYear() ? "" : `${year}/`;
	return `${prefix}${date.getMonth() + 1}/${date.getDate()} ${clock(time)}`;
}

export function rangeText(from: number, to: number, now: number): string {
	const start = pointText(from, now);
	const end = pointText(to, now);
	if (to <= from || start === end) return start;
	const sameDay = new Date(from).toDateString() === new Date(to).toDateString();
	return `${start}–${sameDay ? clock(to) : end}`;
}
