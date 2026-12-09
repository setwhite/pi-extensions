# 0082 每回合非空回复落 output-<seq>.md

只要回合产出非空文本，无论是否超过 `summaryMaxChars`，一律原子写 `<runDir>/output-<seq>.md`，`seq` 是该回合 `result.json` 的序号。信封 `paths.output` 对非空回复始终带绝对路径；内联摘要仍按 `summaryMaxChars` 截断。空回复不写文件。

原来只在超长时落盘，文件名固定 `output.md`：`steer` 第二回合会覆写第一回合，父代理手上的指针指向最新回合，不是它要的那一份。“值看摘要，传靠指针”要求指针稳定且每回合一份。

代价：每个非空回合一个文件，run 目录文件数随回合增长；同一份文本写两次；`paths.output` 不再是常量名，文案与测试要按 `seq` 拼。
