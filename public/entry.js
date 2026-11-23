// 时间线条目行的缩进层级：用逐层解析出的 depth（4 空格一级），不用原始空格数。
// 最多显示 3 级，更深的不再往里推，免得把正文挤没了。
export function depthClass(depth) {
  const n = Number.isFinite(depth) && depth > 0 ? Math.min(Math.floor(depth), 3) : 0;
  return `entry depth-${n}`;
}
