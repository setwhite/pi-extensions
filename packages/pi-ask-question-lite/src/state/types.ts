import type { Question } from "../schema/index.ts";

/** 按选项下标记的补充说明：多选每个选项一条，单选只可能有选中那一条。 */
export type OptionNotes = Record<string, string>;

export type Answer = {
	index: number;
	question: string;
	selected: number[];
	custom?: string;
	/** 单选的补充说明。 */
	note?: string;
	/** 多选的补充说明，键是选项下标。 */
	notes?: OptionNotes;
	preview?: string;
};

export type Outcome =
	| { kind: "submit"; answers: Answer[]; skipped: number[] }
	| { kind: "abort" };

/** 工具结果的 `details`：回放与界面都读它。 */
export type AskDetails = {
	answers: Answer[];
	skipped?: number[];
	aborted: boolean;
};

export type Focus =
	| { kind: "option"; index: number }
	| { kind: "custom" }
	| { kind: "confirm" };

export type Phase =
	| { kind: "list" }
	| { kind: "note"; option: number; initial: string }
	| { kind: "custom"; initial: string }
	| { kind: "done"; outcome: Outcome };

export type Session = {
	questions: Question[];
	active: number;
	focus: Focus;
	selected: number[][];
	customs: string[];
	optionNotes: OptionNotes[];
	noteDrafts: OptionNotes[];
	customDrafts: string[];
	/** 折叠只改渲染，不动焦点、答案与草稿。 */
	collapsed: boolean;
	phase: Phase;
};

export type Action =
	| { kind: "up" }
	| { kind: "down" }
	| { kind: "nextQuestion" }
	| { kind: "prevQuestion" }
	| { kind: "confirm" }
	| { kind: "toggleCollapse" }
	| { kind: "digit"; value: number }
	| { kind: "annotate" }
	| { kind: "submitEarly" }
	| { kind: "escape" }
	| { kind: "commitNote"; text: string }
	| { kind: "cancelNote"; text: string }
	| { kind: "commitCustom"; text: string }
	| { kind: "cancelCustom"; text: string };
