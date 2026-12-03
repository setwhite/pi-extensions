/**
 * 取下标处的元素。越界时直接报错：断言落在 undefined 上会白跑
 * （例如 toBeUndefined 恒过），测试必须先炸。
 */
export function nth<T>(items: readonly T[], index: number): T {
	const item = items[index];
	if (item === undefined) throw new Error(`no element at index ${index}`);
	return item;
}
