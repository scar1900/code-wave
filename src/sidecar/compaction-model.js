/**
 * 如果配置了 smol route 且与活跃模型不同，给 model 对象设置 compactionModel
 * 指向 smol 模型，让 SDK 压缩候选链优先使用轻量模型而非当前活跃模型。
 * 未配置 smol route 或 smolSelector 等于活跃模型 selector 时直接返回原对象。
 * 空 model 直接返回原值，不访问 settings。
 */
export function applyCompactionModel(model, settings) {
  if (!model) return model;
  const smolSelector =
    settings && typeof settings.getModelRole === "function"
      ? settings.getModelRole("smol")
      : undefined;
  if (!smolSelector || smolSelector === `${model.provider}/${model.id}`) {
    return model;
  }
  return { ...model, compactionModel: smolSelector };
}
