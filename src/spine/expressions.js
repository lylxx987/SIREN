/**
 * spine 表情覆盖层语义：ani 皮肤里眼球/嘴等表情件是一类只含 attachment 时间轴的
 * 数字名动画（"1"/"2"...），游戏在说话期间叠加在 track 1（ShipExpressionHelper.GetExpression
 * → SetAction(expr, 1)）、词毕 SetEmptyAction(1) 清空——两次词之间 track 1 全程为空，
 * 脸部完全由 track 0 动画自带的面部附件驱动（不常挂默认表情，常挂会与 track 0 叠出混合脸）。
 * 本模块提供识别（供触发面板把表情覆盖层排除出动作清单）、词条→表情差分解析与
 * multiple_face 偏移。
 */

/** 表情覆盖层名单：动画时间轴全为 attachment 类型（无骨骼/约束/形变/绘制序/事件）。
 * 数字名升序（非数字名排数字名之后、字典序），首个为默认表情。 */
export function expressionOverlays(spineData) {
  const overlays = spineData.animations.filter(
    (a) =>
      a.timelines.length > 0 &&
      a.timelines.every((t) => t.attachmentNames !== undefined),
  );
  const num = (name) =>
    Number.isFinite(Number(name)) ? Number(name) : Infinity;
  overlays.sort(
    (a, b) =>
      num(a.name) - num(b.name) ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
  return overlays.map((a) => a.name);
}

/**
 * 表情差分解析（烘焙 meta.expression：scripts/extract/spineExpression.js 的产物）。
 * 返回表情动画名；null = 该词条无表情配置；"" = 差分档显式置空（压制主档表情，
 * 游戏 OnDisplayWorld 的 `~= ""` 判定同样不放行）。
 *
 * 语义（游戏 ShipExpressionHelper.GetExpression 的查看器口径）：
 * - Ex 分档（meta.expression.ex[kind]）优先于主档：取最后一个阈值 ≤ intimacy 的档；
 *   无满足档回退主档。查看器无好感数据，调用方恒传 Infinity（全解锁取末档）。
 * - 空串与数值同等参与分档：命中空档 = 誓约后该词条不再换表情（压制主档值）。
 */
export function resolveExpression(expression, kind, { intimacy = Infinity } = {}) {
  if (!expression) return null;
  const tiers = expression.ex?.[kind];
  if (tiers !== undefined) {
    if (typeof tiers === "string") return tiers;
    let picked;
    for (const tier of tiers) {
      if (tier[0] <= intimacy) picked = tier[1];
    }
    if (picked !== undefined) return picked;
  }
  const base = expression.kinds[kind];
  if (typeof base === "string" && base !== "") return base;
  return null;
}

/**
 * 表情层数字动作偏移（游戏 getMultipFaceAction，multiple_face 烘焙在 dragData.multipleFace）：
 * 动作名可解析为 ≥0 数字且当前待机名命中 data 行时返回 数字 + 行 offset。仅在
 * multipleFaceFlag（当前分区/变体名 ∈ name 名单）开启时生效；返回 null = 不适用。
 */
export function applyMultipleFace(multipleFace, variantName, idleName, action) {
  if (!multipleFace || !multipleFace.names.includes(variantName)) return null;
  const num = Number(action);
  if (!Number.isFinite(num) || num < 0) return null;
  for (const [idle, offset] of multipleFace.data) {
    if (idle === idleName) return String(num + offset);
  }
  return null;
}
