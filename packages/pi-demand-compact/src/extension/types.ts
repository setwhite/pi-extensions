export const KIND = "pi-demand-compact";
export const VERSION = 3;

export type WiringOptions = {
	readonly env?: NodeJS.ProcessEnv;
	readonly configPath?: string;
};

export type ArchiveDetails = {
	readonly kind: typeof KIND;
	readonly version: typeof VERSION;
	readonly archivePath: string;
	readonly entries: number;
	readonly retainedUsers: number;
};
