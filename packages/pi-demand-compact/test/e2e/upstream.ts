import { readFile } from "node:fs/promises";

export function upstreamChangelog() {
	return readFile(
		new URL(
			"../CHANGELOG.md",
			import.meta.resolve("@earendil-works/pi-coding-agent"),
		),
		"utf8",
	);
}

export function upstreamReference(log: string, number: string) {
	for (const section of log.split(/^## \[/m).reverse()) {
		const version = /^(\d+\.\d+\.\d+)\]/.exec(section)?.[1];
		if (!version) continue;
		for (const [, url, id] of section.matchAll(
			/\]\((https:\/\/github\.com\/earendil-works\/pi\/(?:issues|pull)\/(\d+))\)/g,
		)) {
			if (id === number && url) return { version, url };
		}
	}
	throw new Error(`Missing upstream release for #${number}`);
}
