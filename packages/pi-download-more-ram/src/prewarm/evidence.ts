import type { PagePlan } from "../pages/index.ts";

// 只取正文，不把可能继承自前页的 task 行当成本页证据。
export function pageEvidence(page: PagePlan, maxChars: number): string[] {
	const user: string[] = [];
	const files = new Set<string>();
	const notes: string[] = [];
	const output: string[] = [];
	const events: string[] = [];
	for (const { entries } of page.turns) {
		for (const { role, content, tool, part } of entries) {
			if (!content && !tool) continue;
			const first = content.trim().split(/\r?\n/, 1)[0];
			if (role === "user" && first && (part ?? 1) === 1) user.push(first);
			if (role === "other" && first) events.push(first);
			if (role === "assistant" && first && !/^\S+ \{/.test(first))
				notes.push(first);
			if (tool) notes.push(tool.split(/\r?\n/, 1)[0] ?? "");
			if (files.size < 4)
				for (const match of content.matchAll(
					/\b[\w.-]{1,100}\.(?:tsx?|jsx?|mjs|py|go|rs|java|md|json|ya?ml|toml|sh)\b/gi,
				)) {
					files.add(match[0]);
					if (files.size >= 4) break;
				}
			if (
				role !== "user" &&
				role !== "assistant" &&
				role !== "other" &&
				first
			) {
				const meaningful = content
					.split(/\r?\n/)
					.find(
						(line) =>
							line.trim() &&
							!/^(Script completed|Wall time |Output:|==> |[{}[\]])/.test(
								line.trim(),
							),
					);
				if (meaningful) output.push(meaningful.trim());
			}
		}
	}
	const candidates = [
		user[0],
		user.at(-1),
		notes.at(-1),
		events.at(-1),
		...files,
		output.at(-1),
		notes[0],
	];
	const cues = new Set<string>();
	for (const text of candidates) {
		if (!text || cues.size >= 6) continue;
		const cue = Array.from(text.slice(0, 2 * maxChars))
			.slice(0, maxChars)
			.join("")
			.trim();
		if (cue) cues.add(cue);
	}
	return [...cues];
}
