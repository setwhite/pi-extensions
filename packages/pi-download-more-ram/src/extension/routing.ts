/**
 * 后台调用的路由键：主会话 ID 派生，会话内只算一次。
 * 宿主只从 options.sessionId 生成 opencode-go 的 x-opencode-session，空串会被当成缺头。
 */
export function routingIdOf(sessionId: string): string {
	return sessionId.trim() === "" ? crypto.randomUUID() : `${sessionId}-ram`;
}
