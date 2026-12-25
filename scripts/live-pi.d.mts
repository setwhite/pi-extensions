// Each workspace supplies its own Pi SDK. Do not resolve a second copy at the root.
export function resolveLiveModel<Model, ModelRuntime>(
	sdk: {
		SettingsManager: {
			create(
				cwd: string,
				agentDir: string,
			): {
				getDefaultProvider(): string | undefined;
				getDefaultModel(): string | undefined;
			};
		};
		ModelRuntime: {
			create(options: { refreshOnCreate: boolean }): Promise<
				ModelRuntime & {
					getAvailable(provider: string): Promise<readonly Model[]>;
				}
			>;
		};
		getAgentDir(): string;
	},
	cwd: string,
): Promise<{ model: Model; modelRuntime: ModelRuntime }>;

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
