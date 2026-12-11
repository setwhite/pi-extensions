export type UiMode = "overlay" | "status";

/** 与 pi-tui 的 OverlayAnchor 同值。config.ts 不 import 宿主，两边各写一份。 */
export type OverlayAnchor =
	| "top-left"
	| "top-center"
	| "top-right"
	| "left-center"
	| "center"
	| "right-center"
	| "bottom-left"
	| "bottom-center"
	| "bottom-right";

export type OverlayWidth = number | `${number}%`;

export type OverlayMargin = {
	top: number;
	right: number;
	bottom: number;
	left: number;
};

export type Config = {
	tools: { todo: { name: string } };
	plan: {
		maxTasks: number;
		maxSubjectChars: number;
		requireSingleInProgress: boolean;
	};
	ui: {
		mode: UiMode;
		widget: {
			enabled: boolean;
			maxLines: number;
			showCompleted: boolean;
			header: string;
			glyphs: { pending: string; inProgress: string; completed: string };
			completedStyle: "strikethrough" | "dim" | "plain";
		};
		overlay: {
			anchor: OverlayAnchor;
			width: OverlayWidth;
			minTerminalWidth: number;
			margin: OverlayMargin;
		};
		shortcut: { toggle: string };
	};
	lifecycle: { onFinish: "model" | "keep" | "clear" };
	commands: {
		todos: { enabled: boolean };
		export: { enabled: boolean; dir: string; fileNamePattern: string };
		import: { enabled: boolean };
	};
	guidance: {
		description: string;
		promptSnippet: string;
		promptGuidelines: string[];
	};
};

export type LoadOptions =
	| { agentDir: string; configPath?: undefined }
	| { configPath: string; agentDir?: string };
