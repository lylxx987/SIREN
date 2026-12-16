// voice.json（语音清单）烘焙单测：voice_key 继承默认皮肤、group_index 皮肤变体候选、
// resource_key 映射、战斗/礼物 bank 分流、words_extra 档位 Ex cue、main_extra 追加段槽位、
// 无语音皮肤空清单。全部合成 Lua 快照文本，不依赖真资产。
import { suite } from "../helpers/suite.mjs";
import { bakeVoiceFromSources } from "../../extract/core/voiceBake.js";

const { eq, section, finish } = suite("voice bake");

const VOICE = `
pg.base = pg.base or {}
pg.base.character_voice = {}

(function ()
	pg.base.character_voice.unlock = {
		key = "unlock",
		resource_key = "get",
		profile_index = 1
	}
	pg.base.character_voice.login = {
		key = "login",
		resource_key = "login",
		profile_index = 2
	}
	pg.base.character_voice.main1 = {
		key = "main1",
		resource_key = "main_1",
		profile_index = 4
	}
	pg.base.character_voice.main2 = {
		key = "main2",
		resource_key = "main_2",
		profile_index = 5
	}
	pg.base.character_voice.main3 = {
		key = "main3",
		resource_key = "main_3",
		profile_index = 6
	}
	pg.base.character_voice.main4 = {
		key = "main4",
		resource_key = "main_4",
		profile_index = 7
	}
	pg.base.character_voice.touch = {
		key = "touch",
		resource_key = "touch_1",
		profile_index = 11
	}
	pg.base.character_voice.mission = {
		key = "mission",
		resource_key = "task",
		profile_index = 14
	}
	pg.base.character_voice.battle = {
		key = "battle",
		resource_key = "warcry",
		profile_index = 26
	}
	pg.base.character_voice.win_mvp = {
		key = "win_mvp",
		resource_key = "mvp",
		profile_index = 27
	}
	pg.base.character_voice.link2 = {
		key = "link2",
		resource_key = "link2",
		profile_index = 32
	}
	pg.base.character_voice.gift_prefer = {
		key = "gift_prefer",
		resource_key = "present_like",
		profile_index = 78
	}
end)()
`;

const TEMPLATE = `
_G.pg.base.ship_skin_template[100001] = {
	id = 100001,
	painting = "default_skin",
	ship_group = 20101,
	group_index = 0,
	skin_type = -1,
}
_G.pg.base.ship_skin_template[100002] = {
	id = 100002,
	painting = "alt_skin",
	ship_group = 20101,
	group_index = 2,
	skin_type = 3,
}
_G.pg.base.ship_skin_template[100003] = {
	id = 100003,
	painting = "no_words_skin",
	ship_group = 20101,
	group_index = 4,
	skin_type = 3,
}
_G.pg.base.ship_skin_template[100004] = {
	id = 100004,
	painting = "no_voice_skin",
	ship_group = 20102,
	group_index = 0,
	skin_type = -1,
}
`;

const WORDS = `
_G.pg.base.ship_skin_words[100001] = {
	voice_key = 12345,
	main = "默认主界面一|默认主界面二",
	touch = "默认普通触摸",
	gift_dislike = "默认讨厌礼物"
}
_G.pg.base.ship_skin_words[100002] = {
	voice_key = 0,
	main = "变体主界面一|变体主界面二|变体主界面三",
	touch = "变体普通触摸",
	gift_dislike = ""
}
_G.pg.base.ship_skin_words[100004] = {
	voice_key = -1,
	main = "无语音主界面"
}
`;

const EXTRA = `
	pg.base.ship_skin_words_extra[100001] = {
		login = {
			{
				1100,
				"默认登录差分"
			}
		}
	}
	pg.base.ship_skin_words_extra[100002] = {
		touch = {
			{
				100,
				"触区差分"
			}
		},
		main = {
			{
				1100,
				"主界面差分一|主界面差分二|主界面差分三"
			}
		},
		main_extra = {
			{
				1100,
				"追加主界面一|追加主界面二"
			}
		},
		battle = {
			{
				1100,
				"战斗差分"
			}
		}
	}
`;

const SOURCES = {
  shipSkinTemplate: TEMPLATE,
  characterVoice: VOICE,
  skinWords: WORDS,
  skinWordsExtra: EXTRA,
};

const bake = (ref, sources = SOURCES) =>
  bakeVoiceFromSources(sources, ref, { info() {}, warn() {} });

section("voice_key 继承与 bank");
{
  const p = bake("alt_skin");
  eq("皮肤 id/painting/group_index", `${p.skin_id}/${p.painting}/${p.group_index}`, "100002/alt_skin/2");
  eq("voice_key 0 继承默认皮肤", p.voice_key, 12345);
  eq(
    "三套 bank 名",
    p.banks,
    { main: "cv-12345", battle: "cv-12345-battle", gift: "cv-12345-gift" },
  );
}

section("皮肤变体候选与 resource_key 映射");
{
  const alt = bake("alt_skin");
  eq("touch 变体在前基础在后", alt.cues.touch, {
    bank: "main",
    names: ["touch_1_2", "touch_1"],
  });
  eq("main1 变体候选", alt.cues.main1, {
    bank: "main",
    names: ["main_1_2", "main_1"],
  });
  eq("mission 用 resource_key task", alt.cues.mission, {
    bank: "main",
    names: ["task_2", "task"],
  });
  const base = bake("default_skin");
  eq("基皮肤无 group 后缀", base.cues.touch, {
    bank: "main",
    names: ["touch_1"],
  });
}

section("战斗与礼物 bank 分流");
{
  const alt = bake("alt_skin");
  eq("battle → battle bank 带变体候选", alt.cues.battle, {
    bank: "battle",
    names: ["warcry_2", "warcry"],
  });
  eq("win_mvp → battle bank", alt.cues.win_mvp, {
    bank: "battle",
    names: ["mvp_2", "mvp"],
  });
  eq("link2 → battle bank", alt.cues.link2, {
    bank: "battle",
    names: ["link2_2", "link2"],
  });
  eq("gift_prefer → gift bank", alt.cues.gift_prefer, {
    bank: "gift",
    names: ["present_like"],
  });
  eq("gift_dislike 词非空才出", alt.cues.gift_dislike, undefined);
  eq("基皮肤有 gift_dislike 词", bake("default_skin").cues.gift_dislike, {
    bank: "gift",
    names: ["present_dislike"],
  });
}

section("Ex cue 与追加主界面段");
{
  const alt = bake("alt_skin");
  eq("触区 Ex 档位 100", alt.cues.touch_ex, {
    bank: "main",
    names: ["touch_1_ex100"],
  });
  eq("主界面 Ex 用 words_extra.main 档位", alt.cues.main1_ex, {
    bank: "main",
    names: ["main_1_ex1100"],
  });
  eq("战斗词 Ex 留战斗 bank", alt.cues.battle_ex, {
    bank: "battle",
    names: ["warcry_ex1100"],
  });
  eq("main_extra 第一段槽位 4", alt.cues.main_4, {
    bank: "main",
    names: ["main_4_ex1100"],
  });
  eq("main_extra 第二段槽位 5", alt.cues.main_5, {
    bank: "main",
    names: ["main_5_ex1100"],
  });
  eq("无差分词的词条不出 Ex", alt.cues.login_ex, undefined);
}

section("台词/差分数据回退默认皮肤");
{
  const p = bake("no_words_skin");
  eq("voice_key 回退默认皮肤", p.voice_key, 12345);
  eq("group_index 4 的登录候选", p.cues.login, {
    bank: "main",
    names: ["login_4", "login"],
  });
  eq("words_extra 回退默认皮肤", p.cues.login_ex, {
    bank: "main",
    names: ["login_ex1100"],
  });
  eq("默认 main 两段无主界面 Ex", p.cues.main1_ex, undefined);
}

section("负 voice_key 不出清单");
{
  const p = bake("no_voice_skin");
  eq("voice_key 为 null", p.voice_key, null);
  eq("banks 为 null", p.banks, null);
  eq("cues 为空", Object.keys(p.cues).length, 0);
}

finish();
