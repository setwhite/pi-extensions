# pages

入口是 `src/pages/index.ts`：`planPages` / `estimateTokens`（纯核），以及页文件、页号、index 文件与过期清理（壳）。

## 用法

- `planPages` 只吃普通值，算出页边界与页路径；不写盘。
- 页文件一旦写出不再改写。同路径二次写入直接跳过。
- 页号来自 `<session8>/.next-page`，只进不退，清理页不删计数器。
- 超预算的目录组搬进 `index-NNN.md`，编号同样只进不退。
- `cleanExpiredPages` 按保留天数删页，不碰计数器与 index 文件。

## 取舍

- `io.ts` 只放原子写与容错读。`file.ts` 与 `number.ts` 互相需要，低层助手放 `io.ts` 断环。
- 页路径格式 `p<page>-t<seq>-<turn>-<fp>.md` 是模型与程序之间的契约，改它要同步目录解析与预热。
- `estimateTokens` 是估算，不追求与宿主 tokenizer 一致；只用于预算。

## 测试

`test/pages/pages.test.ts` 只经导出函数测；真实临时目录，不 mock fs。
