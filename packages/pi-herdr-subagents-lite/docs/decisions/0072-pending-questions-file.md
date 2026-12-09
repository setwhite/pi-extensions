# 0072 待答问题落 questions.json，不靠 turn_end 让位

子代理调用 `request_input` 后，父代理仍要能把它当“提问”而不是“完成”结算。

`request_input` 写 `result.json`（`state: "needs_input"`）后，工具结果会让模型再跑一个回合。这个回合结束时 `turn_end` 又写一次 `result.json`，把 `needs_input` 盖成 `turn_end`。真机 e2e 直接复现：seq 1 是 `needs_input`，seq 2 变成 `turn_end: "Ending turn."`，问题静默丢失。

- `request_input` 同时写 `<run 目录>/questions.json`，原子替换。
- `turn_end` 落盘时若 `questions.json` 还在，仍写 `needs_input` 并带上问题。
- 父代理把答案 steer 回去之前删掉 `questions.json`，下一次 `turn_end` 才写回 `turn_end`。
- 提问后继续跑多个回合也无所谓：状态一直是 `needs_input`。

代价：run 目录多一个文件；`request_input` 与 `turn_end` 两条写入路径都要读它。父代理删文件与子代理写文件之间没有锁，但答案投递前删除、子侧下一回合才写，实际不会撞上。
