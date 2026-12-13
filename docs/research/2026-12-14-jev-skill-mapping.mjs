// Jev (typesafe/jev-1.14) via OpenRouter Decisions API — can it map a GM's line to a CoC7 check?
const KEY = process.env.OPENROUTER_KEY;
const OPTIONS = {
  spot_hidden: "侦查 Spot Hidden",
  listen: "聆听 Listen",
  library_use: "图书馆使用 Library Use",
  occult: "神秘学 Occult",
  psychology: "心理学 Psychology",
  persuade: "说服 Persuade",
  fast_talk: "话术 Fast Talk",
  intimidate: "恐吓 Intimidate",
  charm: "魅惑 Charm",
  first_aid: "急救 First Aid",
  medicine: "医学 Medicine",
  stealth: "潜行 Stealth",
  track: "追踪 Track",
  climb: "攀爬 Climb",
  jump: "跳跃 Jump",
  swim: "游泳 Swim",
  dodge: "闪避 Dodge",
  fighting_brawl: "斗殴 Fighting (Brawl)",
  firearms_handgun: "射击（手枪）Firearms (Handgun)",
  locksmith: "锁匠 Locksmith",
  mechanical_repair: "机械维修 Mechanical Repair",
  drive_auto: "汽车驾驶 Drive Auto",
  navigate: "导航 Navigate",
  history: "历史 History",
  appraise: "估价 Appraise",
  sleight_of_hand: "妙手 Sleight of Hand",
  str: "力量 STR（属性）",
  con: "体质 CON（属性）",
  dex: "敏捷 DEX（属性）",
  int: "智力/灵感 INT（属性，灵感检定）",
  pow: "意志 POW（属性）",
  edu: "教育/知识 EDU（属性，知识检定）",
  luck: "幸运 Luck",
  san: "理智 SAN（理智检定）",
  none: "不需要检定 / 不是在要求检定",
};
const CASES = [
  ["铁拳·冈，你踏进大堂——把那次目击检定掷出来，告诉我你看见了什么。", "spot_hidden", true],
  [
    "周慎，七个陌生符文就在你指甲缝里——把那次神秘学检定掷出来，你认得出这排东西吗？",
    "occult",
    true,
  ],
  ["你屏住呼吸贴在门上，仔细听隔壁的动静。", "listen", true],
  ["察言观色一下，看他是不是在撒谎。", "psychology", true],
  ["你试着给他包扎止血。", "first_aid", true],
  ["翻遍藏书阁，找关于这个符号的记载。", "library_use", true],
  ["悄悄跟在他身后，别被发现。", "stealth", true],
  ["一拳砸向他的脸！", "fighting_brawl", true],
  ["爬上那堵湿滑的墙。", "climb", true],
  ["说服守卫放你们进去。", "persuade", true],
  ["吓唬他，让他吐出实话。", "intimidate", true],
  ["撬开那把铜锁。", "locksmith", true],
  ["飞刀迎面而来——躲开它！", "dodge", true],
  ["踩死油门，甩掉后面的追兵。", "drive_auto", true],
  ["力量检定，推开那块巨石。", "str", true],
  ["roll str", "str", true],
  ["侦查", "spot_hidden", true],
  ["观察四周，有没有什么异样？", "spot_hidden", true],
  ["一个念头闪过——过个灵感吧。", "int", true],
  ["那东西从井里爬出来的样子……所有人过理智检定。", "san", true],
  ["他的眼神在你脸上停留得有点久——你觉得他在打什么主意？读一读他。", "psychology", true],
  ["你蹲下来看泥地上那串脚印，能顺着它找到去向吗？", "track", true],
  ["这只青花瓶值多少银子，掂量一下。", "appraise", true],
  ["趁他不注意，把钥匙从他腰间顺过来。", "sleight_of_hand", true],
  ["这位老者的病症你见过吗？给他把把脉。", "medicine", true],
  ["你还记得书院里学过的前朝旧事吗？", "history", true],
  ["门后的低语越来越清楚，你竖起耳朵——", "listen", true],
  ["给我一个 Spot Hidden。", "spot_hidden", true],
  ["进行一次 Psych 检定。", "psychology", true],
  ["众人走进茶馆坐下，点了一壶龙井。", "none", false],
  ["你们沿着官道继续前行，天色渐渐暗了下来。", "none", false],
];
let ok = 0,
  okCheck = 0,
  cost = 0;
const rows = [];
for (const [line, want, isCheck] of CASES) {
  const t0 = performance.now();
  const res = await fetch("https://openrouter.ai/api/alpha/decisions", {
    method: "POST",
    headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: "typesafe/jev-1.14",
      state: ["跑团（克苏鲁的呼唤 7 版）。主持人（DM）刚刚对玩家说：", line],
      questions: {
        is_check: {
          type: "noul",
          instructions: "DM 这句话是在要求某个角色进行一次技能、属性或理智检定（掷骰）吗？",
        },
        skill: {
          type: "choice",
          instructions: "DM 要求的是哪一项检定？如果不是在要求检定，选 none。",
          criteria: OPTIONS,
        },
      },
    }),
  });
  const ms = Math.round(performance.now() - t0);
  const body = await res.json();
  if (!res.ok) {
    console.log(res.status, JSON.stringify(body).slice(0, 600));
    process.exit(1);
  }
  const sk = body.skill ?? body.answers?.skill ?? body;
  const ic = body.is_check ?? body.answers?.is_check;
  const pick = sk.choice;
  const top2 = Object.entries(sk.probabilities ?? {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([k, v]) => `${k}:${v.toFixed(2)}`)
    .join(" ");
  const pYes = ic?.noul ?? ic?.probability ?? ic?.value;
  const hit = pick === want;
  ok += hit;
  const checkHit = pYes >= 0.5 === isCheck;
  okCheck += checkHit;
  cost += body.usage?.cost ?? 0;
  rows.push(
    `${hit ? "✅" : "❌"} ${checkHit ? "✅" : "❌"} ${String(ms).padStart(4)}ms  want=${want.padEnd(14)} got=${String(pick).padEnd(14)} conf=${sk.confidence?.toFixed(2)} [${top2}] isCheck=${pYes?.toFixed?.(2)}  「${line.slice(0, 24)}」`,
  );
  if (rows.length === 1) console.log("raw sample:", JSON.stringify(body).slice(0, 700));
}
console.log(rows.join("\n"));
console.log(
  `\nskill: ${ok}/${CASES.length}   is_check: ${okCheck}/${CASES.length}   total cost: $${cost.toFixed(6)}`,
);
