// Each workspace supplies its own Pi SDK. Do not resolve a second copy at the root.
export function withLivePi<Session, Extension>(
	sdk: {
		createAgentSession: (...args: never[]) => Promise<{ session: Session }>;
		DefaultResourceLoader: new (options: {
			cwd: string;
			agentDir: string;
			extensionFactories: Extension[];
		}) => unknown;
	},
	options: { extensions: Extension[]; tools: string[]; maxReplies?: number },
	run: (session: Session) => Promise<void>,
): Promise<void>;
