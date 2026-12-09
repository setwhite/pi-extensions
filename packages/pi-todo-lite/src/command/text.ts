/** 用户给带空格的路径时会加引号。 */
export function stripQuotes(value: string): string {
	const quote = value[0];
	if (
		value.length >= 2 &&
		(quote === '"' || quote === "'") &&
		value.endsWith(quote)
	)
		return value.slice(1, -1).trim();
	return value;
}

/** 相等时给 0：同名项的先后交给 sort 的稳定性。给 1 会让顺序取决于引擎实现。 */
export function compareByName(
	a: { name: string },
	b: { name: string },
): number {
	if (a.name < b.name) return -1;
	return a.name > b.name ? 1 : 0;
}
