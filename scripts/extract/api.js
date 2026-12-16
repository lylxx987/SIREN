// 纯内存提取入口：bundle 字节进，产物经 sink 出，Node CLI 与 WebView 编排层共同消费。
// 本模块平台无关（不 import node:fs）；文件读写由调用方注入：
//   - CLI（scripts/extract.js）：sink 落盘到 models/，pngEncode 走 png.js
//   - 移动端：sink 进内存 FileStore + cacheDir，textureMode "astc" 直通压缩纹理
//
// sink(dir, relPath, bytes)：dir 是产物目录（"fulici/fulici_2" 或 "changeskin/<action>"），
// relPath 相对 dir（如 "textures/texture_00.png"、"motions/idle.motion3.json"）；
// bytes 是 Uint8Array（JSON 一律 UTF-8 编码）。
// 返回 meta：{ type, dir, ...产物摘要 }，dir 供调用方定位输出目录。
// L2D 分支实现在 l2d/extract.js，spine 取景几何在 spine/geometry.js。

import { loadBundleFromBytes } from "./core/bundle.js";
import { toU8, jsonBytes } from "./core/bytes.js";
import {
  isAstcFormat,
  decodeAstcRgba,
  readAstcRaw,
  packAstcTexture,
} from "./core/texture.js";
import { readTemplateByPainting } from "./core/lua.js";
import { extractL2d } from "./l2d/extract.js";
import { bakeVoiceFromSources } from "./core/voiceBake.js";
import { isSpineBundle, bakeSpine } from "./spine/bake.js";
import {
  bakeSpineExpression,
  bakeSpineProfile,
} from "./spine/expression.js";

// 模型 id -> 角色目录名：fulici_2 -> fulici，shengluyisi_2 -> shengluyisi
function charName(modelId) {
  return modelId.replace(/_\d+$/, "");
}

// 贴图产物编码钩子：ASTC 按纹理模式分流（png=解码成 PNG 字节 / astc=原始块直通），
// 非 ASTC 交给 unityfs-js 的导出管线（浏览器兼容）。返回 { name, bytes }。
function makeEmitImage(textureMode, pngEncode) {
  return async (info, bundle) => {
    const tex = info.object;
    if (isAstcFormat(tex.textureFormat)) {
      if (textureMode === "astc") {
        const raw = readAstcRaw(tex, bundle.manager);
        return { name: `${info.name}.astc`, bytes: packAstcTexture(raw) };
      }
      if (!pngEncode)
        throw new Error(
          "textureMode png 需要 pngEncode 编码器（Node CLI 注入）",
        );
      const { width, height, rgba } = await decodeAstcRgba(tex, bundle.manager);
      return {
        name: `${info.name}.png`,
        bytes: pngEncode(rgba, width, height),
      };
    }
    return {
      name: `${info.name}.png`,
      bytes: toU8(
        (await bundle.manager.exportFile(info, { type: "uint8Array" })).data
          .raw,
      ),
    };
  };
}

// spine 皮肤的显示名：模板文本查 painting（bundle 名全小写），查不到回退空串由 bakeSpine 回退 painting 名
function spineDisplayName(templateText, modelId) {
  if (!templateText) return "";
  try {
    return readTemplateByPainting(templateText, modelId).name;
  } catch {
    return "";
  }
}

// 语音清单（voice.json）烘焙与落盘：L2D 与 spine 皮肤共用；快照缺表时跳过
function emitVoiceManifest({ lua, skinRef, id, dir, emit, info, warn }) {
  if (!lua || !lua.characterVoice || !lua.skinWords) return;
  try {
    const product = bakeVoiceFromSources(lua, skinRef, { info, warn });
    emit(`${id}.voice.json`, jsonBytes(product, null, 2));
    info(
      `  voice: ${dir}/${id}.voice.json（${product.banks?.main ?? "无 bank"}，${Object.keys(product.cues).length} 条 cue）`,
    );
  } catch (e) {
    warn(`voice.json 烘焙失败，已跳过: ${e.message}`);
  }
}

/**
 * 提取一个皮肤（L2D / ani spine / changeskin 转场三类自动分流）。
 * @param {object} opts
 *   id                皮肤 bundle 名（如 fulici_2；changeskin 转场即 action 名如 jianwu3c）
 *   mainBundleBytes   主 bundle 字节（精确大小 Uint8Array）
 *   resBundleBytes    spine 皮肤的 <id>_res 字节；无则按 changeskin 判定分支或抛缺资源对
 *   textureMode       "png"（默认，CLI，ASTC 解码成 PNG）| "astc"（移动端，原始块直通）
 *   lua               { shipL2d, shipSkinTemplate, mainuiShift, spineDragConst, spineExpression, spineExpressionEx, characterVoice, skinWords, skinWordsExtra } 文本；null 跳过 l2d.json/profile.json/voice.json/expression（基础模型不受影响）
 *   skinRef           l2d.json 烘焙的皮肤引用（id 或 painting 名，缺省用 id）
 *   includeInventory  是否产出 <id>.inventory.json（逆向参考，移动端传 false）
 *   bundlePath        inventory.json 的 bundle 标注（来源路径记录，CLI 传相对路径）
 *   pngEncode         (rgba, width, height) => Uint8Array，textureMode png 时必填（Node 注入）
 *   sink              (dir, relPath, bytes) => void|Promise，dir 为产物目录、relPath 相对 dir
 *   onProgress        (pct: 0-100, label: string) => void
 *   warn / info       告警与摘要日志（CLI 注入 console 封装）
 * @returns meta { type: "l2d"|"spine"|"changeskin", dir, ...产物摘要 }
 */
export async function extractSkin(opts) {
  const {
    id,
    mainBundleBytes,
    resBundleBytes = null,
    textureMode = "png",
    lua = null,
    skinRef = id,
    includeInventory = true,
    bundlePath = null,
    pngEncode = null,
    sink,
    onProgress = () => {},
    warn = () => {},
    info = () => {},
  } = opts;

  const bundle = await loadBundleFromBytes(mainBundleBytes);
  const emitImage = makeEmitImage(textureMode, pngEncode);
  // spine 档案页词条清单（<id>.profile.json，游戏 voice_name 标签）：character_voice
  // 快照缺失/模板无该 painting/词条全被滤掉时跳过（面板回退内置类别清单）
  const emitSpineProfile = async (dir) => {
    if (!lua?.characterVoice) return;
    try {
      const profile = bakeSpineProfile({
        characterVoiceText: lua.characterVoice,
        templateText: lua.shipSkinTemplate,
        wordsText: lua.skinWords,
        wordsExtraText: lua.skinWordsExtra,
        painting: id,
      });
      if (!profile?.entries?.length) return;
      sink(dir, `${id}.profile.json`, jsonBytes(profile, null, 2));
      info(
        `  profile: ${dir}/${id}.profile.json（${profile.entries.length} 词条按钮）`,
      );
    } catch (e) {
      warn(`spine profile.json 烘焙失败，已跳过: ${e.message}`);
    }
  };

  // --- Ani（spine）皮肤分支：主 bundle 只有 SkeletonGraphic 预制体，骨架数据在 <painting>_res
  if (isSpineBundle(bundle)) {
    // changeskin 换装转场 prefab（ship_skin_template 的 change_skin.action 指名，如 jianwu3c）：
    // 骨架/图集/贴图全部内嵌主 bundle，无 _res 依赖对。烘到全局共享目录 changeskin/<action>/
    // 主包自包含判定：内嵌 .skel TextAsset = 骨架/图集/贴图全部并入主包（changeskin
    // 转场与 9.8 重导出后的 spine 皮肤同为此结构）。此时主包是骨架权威——本地残留的
    // 旧结构 _res（设备索引已无此文件）不得再喂进解析链，否则旧格式毒化烘焙。
    const embeddedSkel = bundle
      .byClass("TextAsset")
      .some((t) => t.name.endsWith(".skel"));
    if (!resBundleBytes) {
      if (!embeddedSkel) {
        throw new Error(`缺少 ${id}_res（spine 骨架资源对）`);
      }
      const dir = `changeskin/${id}`;
      const meta = await bakeSpine(id, bundle, bundle, id, {
        sink: (rel, bytes) => sink(dir, rel, bytes),
        emitImage,
        onProgress,
      });
      onProgress(100, "完成");
      info(
        `换装转场烘焙完成: ${id}（${meta.variants.length} 个骨架变体）-> ${dir}`,
      );
      return { type: "changeskin", dir, meta };
    }
    if (embeddedSkel) {
      // spine 皮肤新结构（9.8）：主包自包含，本地残留 _res 忽略（拉取链已按设备索引清理）
      const dir = `${charName(id)}/${id}`;
      const meta = await bakeSpine(
        id,
        bundle,
        bundle,
        spineDisplayName(lua?.shipSkinTemplate, id),
        {
          sink: (rel, bytes) => sink(dir, rel, bytes),
          emitImage,
          onProgress,
          dragConst: lua?.spineDragConst ?? null,
          expression: bakeSpineExpression({
            baseText: lua?.spineExpression ?? null,
            exText: lua?.spineExpressionEx ?? null,
            templateText: lua?.shipSkinTemplate ?? null,
            wordsText: lua?.skinWords ?? null,
            wordsExtraText: lua?.skinWordsExtra ?? null,
            painting: id,
          }),
        },
      );
      await emitSpineProfile(dir);
      emitVoiceManifest({
        lua,
        skinRef,
        id,
        dir,
        emit: (rel, bytes) => sink(dir, rel, bytes),
        info,
        warn,
      });
      onProgress(100, "完成");
      info(
        `spine 皮肤烘焙完成: ${meta.name}（${meta.variants.length} 个骨架变体）-> ${dir}`,
      );
      return { type: "spine", dir, meta };
    }
    const dir = `${charName(id)}/${id}`;
    const resBundle = await loadBundleFromBytes(resBundleBytes);
    const meta = await bakeSpine(
      id,
      bundle,
      resBundle,
      spineDisplayName(lua?.shipSkinTemplate, id),
      {
        sink: (rel, bytes) => sink(dir, rel, bytes),
        emitImage,
        onProgress,
        // spinepaintingconst.lua 文本（拖拽交互配置源）；缺快照传 null，产物无 dragData 字段
        dragConst: lua?.spineDragConst ?? null,
        // ship_skin_expression(+_ex) 烘焙产物（表情差分映射）；缺快照传 null，无表情层
        expression: bakeSpineExpression({
          baseText: lua?.spineExpression ?? null,
          exText: lua?.spineExpressionEx ?? null,
          templateText: lua?.shipSkinTemplate ?? null,
          wordsText: lua?.skinWords ?? null,
          wordsExtraText: lua?.skinWordsExtra ?? null,
          painting: id,
        }),
      },
    );
    await emitSpineProfile(dir);
    emitVoiceManifest({
      lua,
      skinRef,
      id,
      dir,
      emit: (rel, bytes) => sink(dir, rel, bytes),
      info,
      warn,
    });
    onProgress(100, "完成");
    info(
      `spine 皮肤烘焙完成: ${meta.name}（${meta.variants.length} 个骨架变体）-> ${dir}`,
    );
    return { type: "spine", dir, meta };
  }

  // --- L2D 分支
  const dir = `${charName(id)}/${id}`;
  const meta = await extractL2d({
    id,
    bundle,
    dir,
    emit: (rel, bytes) => sink(dir, rel, bytes),
    emitImage,
    textureMode,
    lua,
    skinRef,
    includeInventory,
    bundlePath,
    onProgress,
    warn,
    info,
  });
  emitVoiceManifest({
    lua,
    skinRef,
    id,
    dir,
    emit: (rel, bytes) => sink(dir, rel, bytes),
    info,
    warn,
  });
  return { type: "l2d", dir, ...meta };
}
