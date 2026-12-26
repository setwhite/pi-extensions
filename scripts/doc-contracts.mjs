// GitHub-style headings used by the repository's Markdown (not a Markdown parser).
export function prose(text) {
	return text.replace(/^```[^\n]*\n[\s\S]*?^```[ \t]*$/gm, "");
}

export function headings(text) {
	const ids = new Set();
	return Array.from(prose(text).matchAll(/^(#{1,6})[ \t]+(.+)$/gm), ([, marks, title]) => {
		const base = title.trim().toLowerCase()
			.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
			.replace(/[^\p{L}\p{M}\p{N}_ -]/gu, "").replaceAll(" ", "-");
		let id = base;
		for (let i = 1; ids.has(id); i++) id = `${base}-${i}`;
		ids.add(id);
		return { level: marks.length, title, id };
	});
}

const keep = 3;

// Return a cut point, never silently discard an unrecognized section.
export function releaseHistory(text, version) {
	const titles = Array.from(text.matchAll(/^##[ \t]+(.+)$/gm));
	if (titles[0]?.[1] === "未发布") titles.shift();
	let previous;
	for (const [, title] of titles) {
		const match = /^(\d+\.\d+\.\d+) — (\d{4}-\d\d-\d\d)$/.exec(title);
		if (!match) throw new Error(`invalid release heading: ${title}`);
		const [, current, day] = match;
		const date = new Date(day);
		if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== day)
			throw new Error(`invalid release date: ${day}`);
		if (!previous && current !== version)
			throw new Error(`latest release ${current} != package.json ${version}`);
		if (previous && (previous.day < day ||
			previous.version.localeCompare(current, "en", { numeric: true }) <= 0))
			throw new Error(`duplicate or out-of-order release: ${title}`);
		previous = { version: current, day };
	}
	if (!previous) throw new Error("missing released version");
	const cut = titles[keep]?.index;
	return { keep, count: titles.length, cut };
}

export function indexBlock(text, generated) {
	const begin = "<!-- generated:docs -->";
	const end = "<!-- /generated:docs -->";
	const start = text.indexOf(begin);
	const stop = text.indexOf(end);
	if (start < 0 || stop <= start || start !== text.lastIndexOf(begin) || stop !== text.lastIndexOf(end))
		throw new Error("expected one generated:docs block");
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	return text.slice(0, start + begin.length) + eol + generated.replaceAll(/\r?\n/g, eol) + eol + text.slice(stop);
}
