// 语音播放纯逻辑：动作名->词条 key 映射、voice.json 候选地址解析（L2D 词条与 spine 拖拽 CV）、
// spine 交互的 action_cv/finish_cv 回调时机。全部合成数据，不依赖真实资产与 Audio。
import { suite } from "../helpers/suite.mjs";
import { metaSibling } from "../../../src/platform/assets.js";
import {
  DEFAULT_VOICE_VOLUME,
  getVoiceVolume,
  isVoiceMuted,
  playVoice,
  setVoiceMuted,
  setVoiceVolume,
  stopVoice,
  voiceActionUrls,
  voiceDragUrls,
  voiceGain,
  voiceKeyForAction,
  voiceUrls,
} from "../../../src/stage/voice.js";
import { createSpineInteraction } from "../../../src/spine/interaction.js";

const { eq, section, finish } = suite("voice playback");

section("metaSibling 兼容 L2D 与 spine 入口");
{
  eq(
    "L2D meta",
    metaSibling("/models/linuo/linuo_3/linuo_3.model3.json", "voice.json"),
    "/models/linuo/linuo_3/linuo_3.voice.json",
  );
  eq(
    "spine meta",
    metaSibling("/models/antu/antu_3/antu_3.spine.json", "voice.json"),
    "/models/antu/antu_3/antu_3.voice.json",
  );
}

section("动作名 -> character_voice 词条 key");
{
  eq("login", voiceKeyForAction("login"), "login");
  eq("touch_body -> touch", voiceKeyForAction("touch_body"), "touch");
  eq("touch_special -> touch2", voiceKeyForAction("touch_special"), "touch2");
  eq("touch_head -> headtouch", voiceKeyForAction("touch_head"), "headtouch");
  eq("main_3 -> main3", voiceKeyForAction("main_3"), "main3");
  eq("wedding -> propose", voiceKeyForAction("wedding"), "propose");
  eq("complete -> expedition", voiceKeyForAction("complete"), "expedition");
  eq("Ex 后缀沿用基础映射", voiceKeyForAction("touch_body_ex"), "touch_ex");
  eq("主界面 Ex", voiceKeyForAction("main_2_ex"), "main2_ex");
  eq("未知动作不映射", voiceKeyForAction("idle"), null);
  eq("空值不映射", voiceKeyForAction(null), null);
}

const MANIFEST = {
  group_index: 3,
  banks: { main: "cv-10226", battle: "cv-10226-battle", gift: "cv-10226-gift" },
  cues: {
    login: { bank: "main", names: ["login_3", "login"] },
    battle: { bank: "battle", names: ["warcry_3", "warcry"] },
    gift_prefer: { bank: "gift", names: ["present_like"] },
  },
};
const MODEL_URL = "/models/linuo/linuo_3/linuo_3.model3.json";

section("voiceUrls：候选序与 bank 路径");
{
  eq("主 bank 变体在前", voiceUrls(MODEL_URL, MANIFEST, "login"), [
    "/models/linuo/linuo_3/voice/cv-10226/login_3.wav",
    "/models/linuo/linuo_3/voice/cv-10226/login.wav",
  ]);
  eq("战斗 bank", voiceUrls(MODEL_URL, MANIFEST, "battle"), [
    "/models/linuo/linuo_3/voice/cv-10226-battle/warcry_3.wav",
    "/models/linuo/linuo_3/voice/cv-10226-battle/warcry.wav",
  ]);
  eq("礼物 bank", voiceUrls(MODEL_URL, MANIFEST, "gift_prefer"), [
    "/models/linuo/linuo_3/voice/cv-10226-gift/present_like.wav",
  ]);
  eq("无词条/无清单返回空", voiceUrls(MODEL_URL, MANIFEST, "nope"), []);
  eq("无清单返回空", voiceUrls(MODEL_URL, null, "login"), []);
}

section("voiceActionUrls：点击反应动作组名 -> 语音候选");
{
  const manifest = {
    banks: { main: "cv-10226" },
    cues: { touch: { bank: "main", names: ["touch_3", "touch"] } },
  };
  eq("touch_body -> touch", voiceActionUrls(MODEL_URL, manifest, "touch_body"), [
    "/models/linuo/linuo_3/voice/cv-10226/touch_3.wav",
    "/models/linuo/linuo_3/voice/cv-10226/touch.wav",
  ]);
  eq("无映射动作返回空", voiceActionUrls(MODEL_URL, manifest, "touch_idle1"), []);
  eq("无清单返回空", voiceActionUrls(MODEL_URL, null, "touch_body"), []);
}

section("voiceDragUrls：spine 拖拽 CV 主 bank 候选");
{
  eq("raw 非词条 key 时按变体优先展开", voiceDragUrls(MODEL_URL, MANIFEST, "cloth"), [
    "/models/linuo/linuo_3/voice/cv-10226/cloth_3.wav",
    "/models/linuo/linuo_3/voice/cv-10226/cloth.wav",
  ]);
  eq("raw 恰为词条 key 时复用词条候选", voiceDragUrls(MODEL_URL, MANIFEST, "login"), [
    "/models/linuo/linuo_3/voice/cv-10226/login_3.wav",
    "/models/linuo/linuo_3/voice/cv-10226/login.wav",
  ]);
  eq(
    "group_index=0 无变体后缀",
    voiceDragUrls(MODEL_URL, { ...MANIFEST, group_index: 0 }, "cloth"),
    ["/models/linuo/linuo_3/voice/cv-10226/cloth.wav"],
  );
  eq("无 main bank 返回空", voiceDragUrls(MODEL_URL, { cues: {} }, "cloth"), []);
}

section("spine 交互：action 事件播 actionCv，complete 播 finishCv");
{
  const played = [];
  const animations = { normal: {}, act: {} };
  const skins = { default: { name: "default" } };
  const entry0 = { name: "act" };
  let listener = null;
  const state = {
    setAnimation(track, name) {
      return track === 0 ? entry0 : { name };
    },
    clearTrack() {},
    setEmptyAnimation() {},
    addListener(l) {
      listener = l;
    },
    removeListener(l) {
      if (listener === l) listener = null;
    },
  };
  const model = {
    state,
    spineData: { animations: [] },
    skeleton: {
      data: {
        findAnimation: (n) => animations[n] ?? null,
        findSkin: (n) => skins[n] ?? null,
      },
      skin: { name: "default" },
      setSkin() {},
      setSlotsToSetupPose() {},
    },
  };
  const meta = {
    hitAreas: { z: { cx: 0, cy: 0, width: 100, height: 100 } },
    dragData: {
      hitArea: ["z"],
      type: "normal",
      config: [
        {
          hit: "z",
          action: "act",
          actionCv: "touch_1",
          finishCv: ["touch_1", "touch_2"],
        },
      ],
    },
  };
  const interaction = createSpineInteraction(
    { _spineExprName: null },
    meta,
    model,
    {
      idleName: "normal",
      skinName: "default",
      onVoice: (cue) => played.push(cue),
    },
  );
  eq("命中触区消费点击", interaction.tapAt(0, 0), true);
  eq("action 事件前不播语音", played, []);
  listener.event({ data: { name: "action" } });
  eq("action 事件播 actionCv", played, ["touch_1"]);
  listener.event({ data: { name: "action" } });
  eq("actionCv 只响一次（游戏回调置 nil）", played, ["touch_1"]);
  listener.complete(entry0);
  eq("complete 播 finishCv 并回落待机", played.length, 2);
  eq("finishCv 取自候选", ["touch_1", "touch_2"].includes(played[1]), true);
  eq("complete 后监听器已回收", listener, null);
}

section("L2D 点击人物交互点：按命中动作组播报语音");
{
  const { cubismCoreAvailable, loadCubismCore } =
    await import("../helpers/cubism.mjs");
  if (cubismCoreAvailable()) {
    await loadCubismCore();
    const { createActions } =
      await import("../../../src/l2d/motion/actions.js");
    const created = [];
    class FakeAudio {
      constructor(url) {
        this.url = url;
        this.volume = 1;
        created.push(this);
      }
      addEventListener() {}
      play() {
        return Promise.resolve();
      }
      pause() {}
      removeAttribute() {}
      load() {}
    }
    const prevAudio = globalThis.Audio;
    globalThis.Audio = FakeAudio;
    const runtime = {
      firstVisibleHit: (areas) => areas[0] ?? "",
      playHitMotion: (name) => {
        if (name === "none") return null;
        if (name === "touch_idle1") return { group: "touch_idle1" };
        return { group: name.replace(/2$/, "") };
      },
    };
    const ctx = {
      runtime,
      orch: null,
      lastGesture: "tap",
      currentMotion: { value: "" },
      voice: {
        url: MODEL_URL,
        manifest: {
          banks: { main: "cv-10226" },
          cues: {
            touch: { bank: "main", names: ["touch_3"] },
            headtouch: { bank: "main", names: ["headtouch_3"] },
          },
        },
      },
    };
    const actions = createActions(ctx);
    eq("未命中任何动作不播语音", (actions.handleHitAreas(["none"]), created.length), 0);
    actions.handleHitAreas(["touch_body"]);
    eq(
      "命中 touch_body 播 touch 语音",
      created.at(-1)?.url,
      "/models/linuo/linuo_3/voice/cv-10226/touch_3.wav",
    );
    actions.handleHitAreas(["touch_head2"]);
    eq(
      "命中 touch_head 分区播 headtouch 语音",
      created.at(-1)?.url,
      "/models/linuo/linuo_3/voice/cv-10226/headtouch_3.wav",
    );
    const before = created.length;
    actions.handleHitAreas(["touch_idle1"]);
    eq("无对应词条的动作组不触发语音", created.length, before);
    stopVoice();
    if (prevAudio === undefined) delete globalThis.Audio;
    else globalThis.Audio = prevAudio;
  }
}

section("语音音量与静音持久化");
{
  eq("默认音量 80%", getVoiceVolume(), DEFAULT_VOICE_VOLUME);
  eq("默认未静音", isVoiceMuted(), false);
  eq("默认增益 0.8", voiceGain(), DEFAULT_VOICE_VOLUME);

  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
  setVoiceVolume(0.35);
  eq("音量按百分比写入 localStorage", store.get("l2d.voiceVolume"), "35");
  eq("音量状态更新", getVoiceVolume(), 0.35);
  setVoiceVolume(2);
  eq("音量上限钳制 1", getVoiceVolume(), 1);
  setVoiceVolume(-1);
  eq("音量下限钳制 0", getVoiceVolume(), 0);
  setVoiceVolume(0.6);
  setVoiceMuted(true);
  eq("静音写入 localStorage", store.get("l2d.voiceMuted"), "1");
  eq("静音改变增益", voiceGain(), 0);
  eq("静音保留档位", getVoiceVolume(), 0.6);
  setVoiceMuted(false);
  eq("取消静音恢复增益", voiceGain(), 0.6);
  delete globalThis.localStorage;
}

section("播放层音量应用与实时变更");
{
  const created = [];
  class FakeAudio {
    constructor(url) {
      this.url = url;
      this.volume = 1;
      created.push(this);
    }
    addEventListener() {}
    play() {
      return Promise.resolve();
    }
    pause() {}
    removeAttribute() {}
    load() {}
  }
  const prevAudio = globalThis.Audio;
  globalThis.Audio = FakeAudio;
  setVoiceVolume(0.4, false);
  setVoiceMuted(false, false);
  playVoice(["/models/x/voice/a.wav"]);
  eq("新语音按当前音量起播", created.at(-1)?.volume, 0.4);
  setVoiceVolume(0.75, false);
  eq("拖动音量实时作用于播放中语音", created.at(-1)?.volume, 0.75);
  setVoiceMuted(true, false);
  eq("静音实时把播放中语音压到 0", created.at(-1)?.volume, 0);
  setVoiceMuted(false, false);
  eq("取消静音恢复当前档位", created.at(-1)?.volume, 0.75);
  stopVoice();
  if (prevAudio === undefined) delete globalThis.Audio;
  else globalThis.Audio = prevAudio;
  setVoiceVolume(DEFAULT_VOICE_VOLUME, false);
}

finish();
