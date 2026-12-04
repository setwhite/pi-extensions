// 独立 node 进程：两次 getAgent 之间只有 state.delay 的 timer 撑着事件循环。
import { cleanupRuns, setupRun } from "../../support/run-env.ts";

const env = setupRun();
// 第一拍未就绪，强制走一次 delay 再进入 prompt。
env.fake.queueReadiness(false, true);
await env.service.spawn({ id: "alpha", objective: "x" });
await cleanupRuns();
console.log("ok");
