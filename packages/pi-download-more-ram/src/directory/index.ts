export { groupsForPages } from "./parse.ts";
export {
	buildTailInstruction,
	directoryBudget,
	inheritSummary,
	renderDirectory,
	renderGroupLines,
	renderPageList,
	withTailInstruction,
} from "./render.ts";
export type {
	DirectoryGroup,
	DirectoryPointer,
	DirectoryPrompts,
	PageListEntry,
	PageRef,
	TailUserMessage,
} from "./types.ts";
