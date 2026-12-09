# 0009 真机验收不带 -ne

验收“面板变红”用 `pi -e ./packages/pi-ask-question-lite/src/index.ts`，让扩展发现照常跑；`-ne` 只用于隔离其它扩展看渲染。

`herdr:blocked` 只是 `pi.events` 上的事件，消费方是 herdr 装在 `~/.pi/agent/extensions/herdr-agent-state.ts` 的集成，靠扩展发现加载。`-ne` 关掉发现后事件没人听，面板不会变红。实测 `blocked` 在弹窗期间出现，选完变 `working` / `done`，Esc 变 `done`。

代价：真机验收会带上用户装的所有扩展，每次用隔离 tab / pane 跑；依赖 herdr 注入的环境变量，在 herdr 外复现不了。
