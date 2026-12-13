import { estimateTokens } from "../pages/index.ts";

const FIELDS = ["goal", "constraints", "decisions", "progress", "next"];
const HEADER = "## Working state (summary; newer messages take precedence)";

export function workingMemory(
	text: string,
	budget: number,
	previous: string | undefined,
	request: string | undefined,
): string | undefined {
	if (!budget) return;
	const values = new Map<string, string>();
	for (const line of text.split(/\r?\n/)) {
		const match = /^([a-z]+):\s*(.+)$/i.exec(line.trim());
		const key = match?.[1]?.toLowerCase();
		const value = match?.[2]?.trim();
		if (key && FIELDS.includes(key) && value && !values.has(key))
			values.set(key, value);
	}
	if (!values.size) {
		if (previous && estimateTokens(previous) <= budget) return previous;
		if (!request) return;
		values.set("request excerpt", request);
	}
	const lines = [HEADER];
	const fields = [...FIELDS, "request excerpt"].filter((key) =>
		values.has(key),
	);
	const available = budget - estimateTokens(HEADER);
	if (available <= 0) return;
	const share = Math.floor(available / fields.length);
	for (const key of fields) {
		const prefix = `- ${key}: `;
		const value = values.get(key) ?? "";
		const limit = share - estimateTokens(`\n${prefix}`);
		if (limit < 2) continue;
		if (estimateTokens(value) <= limit) {
			lines.push(prefix + value);
			continue;
		}
		// 每条独立限额，避免很长的进度说明挤掉用户约束和下一步。
		const points = Array.from(value);
		let low = 0;
		let high = points.length;
		while (low < high) {
			const mid = Math.ceil((low + high) / 2);
			if (estimateTokens(`${points.slice(0, mid).join("")}…`) <= limit)
				low = mid;
			else high = mid - 1;
		}
		lines.push(`${prefix}${points.slice(0, low).join("")}…`);
	}
	return lines.length > 1 ? lines.join("\n") : undefined;
}
