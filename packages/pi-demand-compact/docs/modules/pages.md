# pages

- `planPages` 优先按完整轮次切页；开启 `splitByUserTurn` 时，过软下限 `minTokens` 后在用户轮起始封页（跳过 `other` 元数据条目判断起始角色），超 `maxTokens` / `maxBytes` / `maxLines`（硬上限 48 KiB、1900 行）时兜底切分。单轮过大先按条目拆分，单条过大再按 Unicode 码点切分正文。跨页条目沿用同一 t 编号，按 part 编号拼接。`preparePageFile` 渲染页内容并计算路径和指纹。这两步不写盘，也不推进页号。
- 页头 task 与页清单摘录共用 `userExcerpt`：把 user 消息的连续空白压成一行，按 Unicode 码点截断（task 60 字，摘录取 `index.maxAnchorChars`）。`pageMarkers` 只取 `part=1` 的 `user` 摘录，工具名跳过 `assistant` 与 `other`；`readPageListEntry` 按同规则从页文件正文重建，忽略续卷片段与 metadata。
- `tool.ts` 负责冷页大工具输入输出的独立落盘，路径为 `<session8>/<owner16>/tools/<toolName>/<hash8>.md`（工具名白名单清洗，内容哈希 8 位）；热区消息不改写。`writePreparedToolFile` 遇同名文件核对字节，冲突时报错。owner16 取完整会话 ID 的 SHA-256 前 16 位；UUIDv7 前 8 位是时间前缀，同前缀会话会共享目录并互相清理，旧版共享工具目录不参与清理。写入幂等且不消耗 `pNNN` 页号。
- 连续预热保留待写页及其计划，未满尾页可以参与下轮合排。`writePreparedPage` 按原目标写入同一份内容，不重新渲染或计算指纹。`writePage` 串联这两步。
- 页和索引通过同目录临时文件排他发布。已有文件内容相同则复用，不改修改时间；内容不同则报错，不覆盖。
- `<session8>/.next-page` 用临时文件替换。写页后中断时，下一轮从现存文件恢复页号。
- 删除过期页前，确保 `.next-page` 和 `.next-page-floor` 都超过待删的最大页号。分配页号时取两份记录、现存页和本轮目录给出的最大值。单份记录损坏时另一份仍可用，下次清理前会修复。旧会话无需补文件。
- 超预算的目录组搬进 `index-<序号>.md`，序号至少补到 3 位，过 999 自然变长；解析只认 3 位以上。编号只进不退。
- 默认保留旧页。[显式开启清理](../specs/0001-demand-paging-compaction.md#页)后，同时清理过期且无引用的页与 `<owner16>/tools/<toolName>/` 下的独立工具文件，不删索引。会话 ID 前 8 位可能相同，页目录只扫描叶子名匹配当前会话条目 ID 的目录；工具目录按 owner16 隔离。
- 清理先收集受保护的文件名，包括旧索引正文提到的页。任一引用索引读不到或找不到标准页名时，先告警，不删页。恢复索引后，下次提交重新检查。
- `navigation.ts` 解析以 `# Compact index v1:` 或旧版 `# RAM index v1:` 开头的导航。每行含页号范围、组数、层级、索引路径和主题样例。普通组行里的文字不产生索引链接。清理按导航层级查到正文并去重，遇到缺失、空白、格式错误或循环引用时暂停删除。
- 页号与 index 序号的解析只在本模块：`prewarm/` 读搬运文件时复用同一套，不另写正则。
- 页路径格式 `p<page>-t<seq>-<turn>-<fp>.md` 是模型与程序之间的契约，改它要同步目录解析与预热。
- `estimateTokens` 是估算，只用于预算，不追求与宿主 tokenizer 一致。
