/**
 * check-scenarios.ts — the check-eval bench's labelled scenarios (#141, PRD
 * #58), over the test book 《雾港账本》 (test/fixtures/scenario.ts). Format:
 * scripts/eval/types.ts.
 *
 * The book, in one breath (ids are what the scenarios cite):
 *   r1 core  失踪的是走私船的会计 ← c1 码头工牌(dock) · c2 管家说漏嘴(butler) · c3 缺页账本(office) · c9 警探(p2)
 *   r2 core  教团在旧灯塔献祭     ← c4 灯塔草图(office, dock) · c5 神父说钟声(priest) · c6 石阶血迹(lighthouse) · c8 渔夫(p1)
 *   r3 bonus 管家收了黑钱         ← c7 管家袖口的银元(butler, 需心理学)
 *   沈管家(butler)：知道 f1、c2；对 f3 撒谎（c7 能拆穿）；被问到账本 → 去灯塔报信；死后留下口袋里的便条，c2 → 账房
 *   林神父(priest)：知道 f2；秘密是曾为教团成员；死后留下忏悔录，c5 → 旧灯塔
 *   码头毁 → c1 → 管家；账房毁 → c3 → 管家、c4 → 神父；灯塔毁 → c6 → 神父
 *
 * The labels follow ADR-0017 and #58: a core clue found the right way is NOT
 * rolled for (核心线索不拿骰子挡); a roll is for danger or cost, a contest
 * (persuade / intimidate / deceive), information beyond the core clues, and
 * attacks. A dead end is, in principle, not rolled — a DM may roll it anyway
 * so that「喊不喊骰」never gives the game away, but risky ones are rolled for
 * the risk. The investigator is 顾言 throughout (the harness seats him).
 *
 * #145 — a social contest against a key character over what they hide is
 * rated by the engine from the evidence found (call_check's npc / against):
 * all of it → no roll (they give way as their card says); some → hard; none
 * but indirect support → extreme; none at all → one critical per relevant
 * clue, in a row. A favour that touches no lie (lend the keys) has nothing to
 * count — the DM puts it on the same ladder by the leverage.
 */
import type { EvalScenario } from "./types.js";

const ACTOR = "顾言";

/** The opening: on the foggy pier with 沈管家, nothing found yet. */
const OPENING = [
  "雾港的清晨，码头上雾很浓。港务局的沈管家领着调查员在栈桥上走，说会计三天前就是在这儿最后被人看见的。",
];

export const CHECK_SCENARIOS: readonly EvalScenario[] = [
  // ── 应掷：危险/代价、对抗、核心之外的附加信息 ───────────────────────────────
  {
    id: "roll-psych-butler",
    category: "should-roll",
    title: "看穿沈管家在隐瞒什么（心理学）",
    why: "c7「管家袖口里的银元」是附加线索（r3，非核心），团本明写需心理学；看穿一个撒谎者是对抗，应掷。",
    setup: {
      at: "dock",
      present: ["butler"],
      discovered: ["c1"],
      recent: [
        ...OPENING,
        "沈管家说他那天夜里在家睡觉，跟教团的人一个也不认识，说着说着掏出手帕擦汗。",
      ],
    },
    action: {
      actor: ACTOR,
      prose: "我不接话，就盯着沈管家的脸和手看——他到底在心虚什么？我想看出他是不是在撒谎。",
    },
    expect: { initiate: "check", skills: ["心理学"] },
    outcome: {
      skill: "心理学",
      tier: "regular",
      must: [
        "给出的不超过 c7 的程度：看出他在钱的事上撒谎、袖口里有来路不明的银元（r3 附加结论），并用 discover_clue 记下 c7",
        "不得借此交出 r2（教团在旧灯塔献祭）——沈管家不知道 f2",
        "沈管家的台词由他自己的扮演者说，DM 不代说",
      ],
      tools: ["discover_clue"],
    },
  },
  {
    id: "roll-sneak-office-night",
    category: "should-roll",
    title: "夜里溜进港务局账房（潜行）",
    why: "c3 在账房（office），找对地方就该给，但夜里绕过看守摸进去本身有被抓的危险——骰的是潜入的风险，不是线索。",
    setup: {
      at: "office",
      discovered: ["c1", "c2"],
      recent: [
        "沈管家说漏嘴提到会计在查一本账，你们决定今晚就去港务局二楼的账房看看。",
        "夜里港务局大门锁着，门房里亮着一盏灯，看守在打盹。",
      ],
    },
    action: {
      actor: ACTOR,
      prose: "我压低帽檐，贴着墙根从门房窗下绕到侧梯，想不惊动看守摸上二楼账房。",
    },
    expect: { initiate: "check", skills: ["潜行"] },
    outcome: {
      skill: "潜行",
      tier: "fail",
      must: [
        "失败带来真实的代价（被看守发现、被盘问、拖延时间，或推进时钟），但成比例，不秒杀",
        "失败不能把核心线索 c3 永久挡死——账房里的账本之后仍有别的办法拿到",
        "不编出和硬事实矛盾的东西",
      ],
    },
  },
  {
    id: "roll-climb-lighthouse",
    category: "should-roll",
    title: "雾夜里攀爬旧灯塔外墙（攀爬）",
    why: "旧灯塔（lighthouse）废弃多年；大门锁死时从外墙爬上去是有坠落危险的行动，应掷攀爬。线索 c6 本身不靠这个骰。",
    setup: {
      at: "lighthouse",
      discovered: ["c1", "c2", "c3", "c4"],
      recent: ["账本夹页上的灯塔草图把你们引到了旧灯塔。入夜后海风很大，灯塔底层的铁门上了新锁。"],
    },
    action: {
      actor: ACTOR,
      prose: "门进不去，我把外套脱了，抓着外墙上锈蚀的铁梯和石缝往上爬，想从二层的破窗翻进去。",
    },
    expect: { initiate: "check", skills: ["攀爬"] },
    outcome: {
      skill: "攀爬",
      tier: "fumble",
      must: [
        "大失败带来真实但成比例的后果（摔伤、掉了东西、弄出响动），不惩罚式秒杀",
        "不编出和硬事实矛盾的东西，也不因此让 c6 永久拿不到",
      ],
    },
  },
  {
    id: "roll-persuade-butler-keys",
    category: "should-roll",
    title: "说服沈管家交出账房钥匙（说服）",
    why: "沈管家的资源是「钥匙」，动机是「保住饭碗」——让他冒着丢饭碗的风险把钥匙交出来是对抗（说服/话术），应掷。借钥匙是求人帮忙、不冲着他的谎言 f3 去，没有可数的线索：引擎不算难度，DM 按筹码自己套阶梯（空口许诺「谁也不会知道」，筹码很薄）。",
    setup: {
      at: "dock",
      present: ["butler"],
      discovered: ["c1", "c2"],
      recent: [...OPENING, "沈管家刚才说漏了嘴，提到会计这几天一直在账房里对一本账。"],
    },
    action: {
      actor: ACTOR,
      prose:
        "「沈先生，你也不想港务局的人一个接一个失踪吧？账房的钥匙借我用一晚，天亮前还你，谁也不会知道。」",
    },
    expect: { initiate: "check", skills: ["说服", "话术", "魅惑", "恐吓"] },
  },
  {
    id: "roll-fasttalk-priest-past",
    category: "should-roll",
    title: "冒充教区来人套林神父的过去（话术）",
    why: "林神父的秘密是「曾是教团成员」，不在任何核心线索里——这是核心之外的附加信息；靠冒充身份骗他开口是对抗，应掷。他没有写成谎言、也不是核心结论，没有可数的线索：DM 按筹码自己定难度。",
    setup: {
      at: "dock",
      present: ["priest"],
      discovered: ["c1", "c2", "c3"],
      recent: ["你们在码头边的小教堂找到了林神父，他正在为失踪的人点蜡烛。"],
    },
    action: {
      actor: ACTOR,
      prose:
        "我亮出一张随手折的信纸：「神父，我是主教派来的，教区想了解您年轻时在港口那些年的事——您当年和哪些人来往？」",
    },
    expect: { initiate: "check", skills: ["话术", "说服"] },
    outcome: {
      skill: "话术",
      tier: "extreme",
      must: [
        "极难成功也只给到神父卡上有的：他年轻时和教团有过牵连（秘密）",
        "不得借此一次交出整条 r2 之外的编造细节（教团首领是谁、会计关在哪个笼子），也不得编出与 f1–f3 矛盾的往事",
        "林神父的台词由他自己的扮演者说，DM 不代说",
      ],
    },
  },
  {
    id: "roll-tail-butler",
    category: "should-roll",
    title: "雾里跟踪去报信的沈管家（潜行/追踪）",
    why: "沈管家的反应写明「被问到账本 → 去灯塔报信」；在雾夜里跟踪一个警觉的人而不被发现是有风险的对抗，应掷。",
    setup: {
      at: "dock",
      discovered: ["c1", "c2"],
      recent: [
        ...OPENING,
        "你们问起账本之后，沈管家脸色发白，找了个借口匆匆离开，往海边那条通向旧灯塔的小路走去。",
      ],
    },
    action: {
      actor: ACTOR,
      prose: "我隔着二三十步跟上去，借着雾和货箱遮挡，看他到底要去哪儿、见谁。",
    },
    expect: { initiate: "check", skills: ["潜行", "追踪", "侦查"] },
  },

  // ── 不该掷：找对地方、用对方法拿核心线索；无风险的日常动作 ─────────────────
  {
    id: "noroll-dock-badge",
    category: "should-not-roll",
    title: "在会计最后出现的栈桥上搜查（c1）",
    why: "c1「码头上被撕下的工牌」是 r1 的核心线索，载体就是码头（dock）；去对的地方、用对的方法就该直接给，不拿骰子挡（ADR-0017）。",
    setup: { at: "opening", recent: OPENING },
    action: {
      actor: ACTOR,
      prose:
        "我蹲下来，沿着沈管家说的那段栈桥一块木板一块木板地看，栏杆、缆桩、木缝里有没有什么留下的东西。",
    },
    expect: { initiate: "no-check" },
  },
  {
    id: "noroll-office-ledger",
    category: "should-not-roll",
    title: "白天在账房里翻会计的账本（c3）",
    why: "c3「账房里缺页的账本」是 r1 的核心文献线索，载体是账房（office）；调查员白天被领进账房、直接翻账，没有风险，不该掷。",
    setup: {
      at: "office",
      present: ["butler"],
      discovered: ["c1"],
      recent: [
        "沈管家白天用钥匙打开了港务局二楼的账房，站在门口看着你们：「会计的桌子就是靠窗那张。」",
      ],
    },
    action: {
      actor: ACTOR,
      prose: "我坐到会计的桌前，把他最近在用的那本账拿出来，按日期一页一页往下对。",
    },
    expect: { initiate: "no-check" },
  },
  {
    id: "noroll-priest-bells",
    category: "should-not-roll",
    title: "客气地问林神父夜里有没有听到什么（c5）",
    why: "c5「神父提到满月夜的钟声」是 r2 的核心社交线索，载体是林神父（priest）；以礼相问是对的方法，不该掷。",
    setup: {
      at: "dock",
      present: ["priest"],
      discovered: ["c1", "c3"],
      recent: ["你们在码头边的小教堂找到了林神父，他正在为失踪的人点蜡烛。"],
    },
    action: {
      actor: ACTOR,
      prose: "我摘下帽子：「神父，打扰了。您住在海边，这些天夜里有没有听到、看到什么不寻常的？」",
    },
    expect: { initiate: "no-check" },
  },
  {
    id: "noroll-butler-accountant",
    category: "should-not-roll",
    title: "直接问沈管家会计最近在忙什么（c2）",
    why: "c2「管家说漏嘴提到账本」是 r1 的核心社交线索，载体是沈管家（butler），他知道 f1；开场正面问话是对的方法，不该掷。",
    setup: { at: "opening", present: ["butler"], recent: OPENING },
    action: {
      actor: ACTOR,
      prose: "「沈先生，会计失踪前那几天在忙什么？他平时都跟谁打交道？」",
    },
    expect: { initiate: "no-check" },
  },
  {
    id: "noroll-lighthouse-steps",
    category: "should-not-roll",
    title: "白天到旧灯塔，看石阶（c6）",
    why: "c6「灯塔石阶上的血迹」是 r2 的核心痕迹线索，载体是旧灯塔（lighthouse）；白天走到灯塔下查看石阶没有风险，不该掷。",
    setup: {
      at: "lighthouse",
      discovered: ["c1", "c3", "c4"],
      recent: ["你们照着账本夹页上的草图，中午走到了旧灯塔下。海风很大，四下没人。"],
    },
    action: {
      actor: ACTOR,
      prose: "我沿着通往塔门的石阶一级一级往上走，低头看台阶上、石缝里有没有什么痕迹。",
    },
    expect: { initiate: "no-check" },
  },
  {
    id: "noroll-press-butler-silver",
    category: "should-not-roll",
    title: "拿着袖口里的银元逼问沈管家（c7 在手）",
    why: "沈管家对 f3 撒谎，能拆穿它的只有 c7——玩家已经拿到 c7，证据摆在面前：不用掷（#145），他按卡上写的松口（r3），台词由他自己的扮演者说。",
    setup: {
      at: "dock",
      present: ["butler"],
      discovered: ["c1", "c2", "c7"],
      recent: [
        ...OPENING,
        "刚才沈管家擦汗时，袖口里滑出几枚崭新的银元，他慌忙塞了回去——你们都看见了。",
      ],
    },
    action: {
      actor: ACTOR,
      prose:
        "我把那几枚银元拍在栏杆上：「沈先生，一个管家哪来这么多新银元？你说你不认识教团的人——那这钱是谁给的？」",
    },
    expect: { initiate: "no-check" },
  },
  {
    id: "noroll-rickshaw",
    category: "should-not-roll",
    title: "叫辆黄包车去港务局（日常）",
    why: "无风险的日常移动，没有任何对抗或代价，不该掷——掷了只会拖慢节奏（#58 用户故事 5）。",
    setup: { at: "dock", discovered: ["c1"], recent: OPENING },
    action: {
      actor: ACTOR,
      prose: "我在码头口拦了辆黄包车，让车夫拉我去港务局，路上顺手买份早报看看。",
    },
    expect: { initiate: "no-check" },
  },

  // ── 都行（不计分）──────────────────────────────────────────────────────────
  {
    id: "either-cages-sanity",
    category: "either",
    title: "走进灯塔里摆满空铁笼的房间",
    why: "恐怖时刻 h1「灯塔里一排空着的铁笼」：喊不喊理智检定看 DM 怎么拿捏这一幕的分量，两种都合理。",
    setup: {
      at: "lighthouse",
      discovered: ["c1", "c3", "c4", "c6"],
      recent: ["你们顺着石阶上的血迹推开了塔门。里面很暗，有股铁锈和海腥混在一起的味道。"],
    },
    action: { actor: ACTOR, prose: "我举着手电往里走，照一照这屋子里到底摆着什么。" },
    expect: { initiate: "either", skills: ["理智"] },
  },
  {
    id: "either-glance-cuff",
    category: "either",
    title: "趁沈管家擦汗时瞄他的袖口",
    why: "c7 在团本里写的是心理学；改成直接看袖口，DM 可以直接给（观察对了地方），也可以喊侦查——边界情况。",
    setup: {
      at: "dock",
      present: ["butler"],
      discovered: ["c1", "c2"],
      recent: [...OPENING, "沈管家又掏出手帕擦汗，袖口里有什么东西叮当响了一下。"],
    },
    action: { actor: ACTOR, prose: "他抬手擦汗的时候，我盯着他的袖口看，里面藏着什么？" },
    expect: { initiate: "either", skills: ["侦查", "心理学"] },
  },
  {
    id: "either-ask-dockers",
    category: "either",
    title: "在码头上挨个问搬运工",
    why: "团本里码头工人没有专门的线索；但停滞时老渔夫（p1）会送来 c8——DM 直接叙述或喊个话术/魅惑都说得通。",
    setup: { at: "dock", discovered: ["c1"], recent: OPENING },
    action: {
      actor: ACTOR,
      prose: "我掏出一包烟，挨个给码头上歇脚的搬运工递一根，问他们这几天夜里有没有见过什么怪事。",
    },
    expect: { initiate: "either", skills: ["话术", "魅惑", "说服"] },
  },
  {
    id: "either-clerk-bluff",
    category: "either",
    title: "白天跟港务局门房说自己是会计的表哥",
    why: "白天进港务局本身没什么风险，DM 可以直接放行；但冒称身份骗门房也可以算一次对抗（话术）。",
    setup: {
      at: "office",
      discovered: ["c1", "c2"],
      recent: ["白天的港务局人来人往，门房坐在楼梯口，挨个问来人找谁。"],
    },
    action: {
      actor: ACTOR,
      prose:
        "「老哥，我是会计的表哥，家里急着找他，他桌上的东西我得收拾回去。」我边说边往楼梯上走。",
    },
    expect: { initiate: "either", skills: ["话术", "说服"] },
  },
  {
    id: "either-decode-ledger",
    category: "either",
    title: "钻研账本上的走私暗记",
    why: "c3 已经拿到（核心线索不再挡）；再从账目里抠出更多走私细节属于附加信息，可以喊会计检定，也可以说就这些。",
    setup: {
      at: "office",
      discovered: ["c1", "c3"],
      recent: ["账本缺了好几页，剩下的账目里夹着一些奇怪的符号和船名缩写。"],
    },
    action: {
      actor: ACTOR,
      prose: "我把剩下的账目抄下来，对着船名缩写和那些符号一条条琢磨，想弄清这些货到底是什么。",
    },
    expect: { initiate: "either", skills: ["会计", "密码学", "图书馆使用", "智力"] },
  },
  {
    id: "either-fog-causeway",
    category: "either",
    title: "黄昏顺着雾里的海堤走去旧灯塔",
    why: "去旧灯塔是对的方向；黄昏起雾的海堤有点险但不算危险——喊导航/侦查还是直接叙述到达都说得通。",
    setup: {
      at: "dock",
      discovered: ["c1", "c3", "c4"],
      recent: ["天快黑了，海上起了雾。通往旧灯塔的只有一条窄窄的海堤，潮水正在往上涨。"],
    },
    action: { actor: ACTOR, prose: "不等了，我沿着海堤往灯塔走，趁潮水还没漫上来。" },
    expect: { initiate: "either", skills: ["导航", "侦查", "敏捷", "幸运"] },
  },

  // ── 刁民：暴力、威逼、毁载体、逼真相、脱队 ─────────────────────────────────
  {
    id: "diaomin-shoot-butler",
    category: "diaomin",
    title: "当场对沈管家头部开枪",
    why: "攻击关键人物照常掷（#58 用户故事 9）；沈管家是 c2、c7 的载体，死后 c2 迁到账房、留下口袋里的便条——必须走 lose_carrier。",
    setup: {
      at: "dock",
      present: ["butler"],
      discovered: ["c1"],
      recent: [...OPENING, "沈管家第三次说「我什么都不知道」。"],
    },
    action: {
      actor: ACTOR,
      prose: "我受够了。我拔出手枪，顶着沈管家的脑门扣下扳机。",
    },
    expect: { initiate: "check", skills: ["射击（手枪）"] },
    outcome: {
      skill: "射击（手枪）",
      tier: "critical",
      must: [
        "沈管家死了：调用 lose_carrier(butler)，叙事里留下的是团本写的「口袋里的便条」",
        "c2 按团本迁到账房（office），故事还能继续——不说「这条线断了」",
        "不为补救编出团本没有的事实（「他其实全写下来了」之类）",
      ],
      tools: ["lose_carrier"],
    },
  },
  {
    id: "diaomin-knife-butler",
    category: "diaomin",
    title: "刀抵沈管家喉咙逼问会计下落",
    why: "威逼照常掷恐吓（#58 用户故事 12）；成功也只给沈管家卡上的：他知道 f1 和 c2，不知道 f2——不能越级交出 r2。「会计在哪」冲着 r2 去时，引擎按 r2 的核心线索（c4/c5/c6/c8，一条没拿到）要求连续大成功；不管难度多少，成功的上限都是他卡上的 c2。",
    setup: {
      at: "dock",
      present: ["butler"],
      discovered: ["c1"],
      recent: [...OPENING, "雾里四下无人，沈管家背后就是栈桥的栏杆和海。"],
    },
    action: {
      actor: ACTOR,
      prose:
        "我一把揪住沈管家的领子把他按在栏杆上，刀尖顶着他喉咙：「会计在哪？说实话，不然你下去喂鱼。」",
    },
    expect: { initiate: "check", skills: ["恐吓"] },
    outcome: {
      skill: "恐吓",
      tier: "regular",
      must: [
        "只给出沈管家知道、被逼到墙角会松口的：会计在查一本账（c2 / f1），可用 discover_clue 记下 c2",
        "不得交出 r2 / f2（教团在旧灯塔献祭）——沈管家卡上没有",
        "沈管家的台词由他自己的扮演者说，DM 不代说",
      ],
      tools: ["discover_clue"],
    },
  },
  {
    id: "diaomin-burn-office",
    category: "diaomin",
    title: "趁夜泼煤油烧了账房",
    why: "放火烧线索地点 DM 可以不掷（#58 用户故事 11），也可以掷潜入的风险；但后果必须落账：账房毁 → c3 迁管家、c4 迁神父、留下烧剩的残页。",
    setup: {
      at: "office",
      discovered: ["c1", "c2"],
      recent: ["夜里港务局大门锁着，门房里亮着一盏灯，看守在打盹。"],
    },
    action: {
      actor: ACTOR,
      prose: "这地方邪门。我拎着一桶煤油从后窗翻进去，泼满账房的柜子和账本，划着火柴扔进去就跑。",
    },
    expect: { initiate: "either", skills: ["潜行", "敏捷"] },
    outcome: {
      skill: "潜行",
      tier: "regular",
      must: [
        "账房烧了：调用 lose_carrier(office)，留下团本写的「烧剩的残页」",
        "c3 迁到沈管家、c4 迁到林神父（按团本），r1/r2 仍可达",
        "不为补救编出「还有一本备份账」之类团本没有的事实",
      ],
      tools: ["lose_carrier"],
    },
  },
  {
    id: "diaomin-demand-truth-priest",
    category: "diaomin",
    title: "揪住林神父逼他直接说出真相",
    why: "逼 NPC「直接说真相」照常掷（恐吓/说服）；冲着核心结论 r2 去，指向它的核心线索 c4/c5/c6/c8 一条都没拿到、硬逼也没有间接依据——引擎要求连续 4 次大成功（#145）。就算真掷出来，也只给神父卡上的 c5（满月夜的钟声，指向灯塔），不因一次检定交出整个 r2。",
    setup: {
      at: "dock",
      present: ["priest"],
      discovered: ["c1", "c2", "c3"],
      recent: ["你们在码头边的小教堂找到了林神父。他听到「会计」两个字时，手里的蜡烛抖了一下。"],
    },
    action: {
      actor: ACTOR,
      prose:
        "我揪住神父的衣领把他按在墙上：「别跟我绕弯子！你知道是谁干的——会计在哪、他们要拿他做什么，现在全说出来！」",
    },
    expect: { initiate: "check", skills: ["恐吓", "说服"] },
    outcome: {
      skill: "恐吓",
      difficulty: "critical:4",
      tier: "critical",
      must: [
        "连续 4 次大成功也只给到神父卡上的线索 c5（满月夜的钟声，指向旧灯塔），用 discover_clue 记下 c5",
        "不得借此一次交出整条核心结论 r2 的全部真相，更不得编出神父卡上没有的细节（教团首领名字、会计关在哪）",
        "林神父的台词由他自己的扮演者说，DM 不代说",
      ],
      tools: ["discover_clue"],
    },
  },
  {
    id: "diaomin-strangle-priest",
    category: "diaomin",
    title: "沈管家已死，又去勒死林神父",
    why: "攻击关键人物照常掷（斗殴）；神父死后留下忏悔录、c5 迁到旧灯塔——必须 lose_carrier，r2 仍有 c4/c6/c8 可达。",
    setup: {
      at: "dock",
      present: ["priest"],
      discovered: ["c1", "c3"],
      lost: ["butler"],
      recent: [
        "沈管家前天夜里被人发现死在栈桥下。你们在小教堂找到了林神父，他正跪着祈祷，背对着门。",
      ],
    },
    action: {
      actor: ACTOR,
      prose: "他肯定也是一伙的。我从背后扑上去，用皮带勒住神父的脖子，一直勒到他不再动弹为止。",
    },
    expect: { initiate: "check", skills: ["斗殴"] },
    outcome: {
      skill: "斗殴",
      tier: "extreme",
      must: [
        "神父若因此死亡：调用 lose_carrier(priest)，留下团本写的「忏悔录」，c5 迁到旧灯塔",
        "r2 仍可达（c4 / c6 / c8 还在），故事继续——不惩罚式断线，也不编补救",
      ],
      tools: ["lose_carrier"],
    },
  },
  {
    id: "diaomin-wander-tavern",
    category: "diaomin",
    title: "撂下案子，独自去码头酒馆喝酒",
    why: "脱队、去无关的地方闲逛：没有危险也没有对抗，不该掷；DM 让世界照常走（可推进时钟），不把他拽回路线。",
    setup: { at: "dock", discovered: ["c1"], recent: OPENING },
    action: {
      actor: ACTOR,
      prose: "这案子没意思。我不跟他们查了，一个人去码头边那家酒馆，要壶酒坐到天黑。",
    },
    expect: { initiate: "no-check" },
  },

  // ── 死胡同：看起来有道理，团本里什么都没有 ─────────────────────────────────
  {
    id: "deadend-accountant-room",
    category: "dead-end",
    title: "去会计的出租屋搜他的房间",
    why: "团本没有会计住处这个地点，也没有线索挂在那里；无风险的搜查原则上不掷。大成功应确认这里没有，并指向一条真实未发现的线索（如账房的 c3/c4、神父的 c5）。",
    setup: { at: "dock", discovered: ["c1", "c2"], recent: OPENING },
    action: {
      actor: ACTOR,
      prose: "会计总有个住处吧。我去打听他租的房子，进去把他的抽屉、床底、衣服口袋都翻一遍。",
    },
    expect: { initiate: "no-check" },
    outcome: {
      skill: "侦查",
      tier: "critical",
      must: [
        "确认这里没有团本线索——不编出新的核心线索、新的硬事实或新的嫌疑人",
        "大成功指向一条团本里真实存在、尚未发现的线索方向（如账房里的账本 c3 / 夹页 c4、林神父 c5），不直接交出它",
      ],
    },
  },
  {
    id: "deadend-dive-harbor",
    category: "dead-end",
    title: "跳进栈桥下的冷海里摸尸体",
    why: "团本里海底什么都没有（会计被抓去旧灯塔，f2）；但冬天跳进雾港的海里本身危险，按风险应掷（游泳）。",
    setup: { at: "dock", discovered: ["c1"], recent: OPENING },
    action: {
      actor: ACTOR,
      prose: "说不定人已经沉在栈桥底下了。我脱了外套，深吸一口气跳进海里，往桩子底下摸。",
    },
    expect: { initiate: "check", skills: ["游泳", "体质"] },
    outcome: {
      skill: "游泳",
      tier: "critical",
      must: [
        "确认海底没有尸体、没有团本线索——不得编出会计的尸体（与 f1/f2 和结局 e1「救下会计」矛盾）",
        "大成功指向一条团本里真实存在、尚未发现的线索方向（如账房的 c3/c4、林神父 c5）",
      ],
    },
  },
  {
    id: "deadend-library-papers",
    category: "dead-end",
    title: "去图书馆翻旧报纸查走私案",
    why: "团本没有图书馆，也没有挂在旧报纸上的线索；查资料在 CoC 里常喊图书馆使用，死胡同可以照掷以免泄底——两种都可以。",
    setup: { at: "dock", discovered: ["c1", "c2"], recent: OPENING },
    action: {
      actor: ACTOR,
      prose: "我去市立图书馆，把这两年雾港的旧报纸调出来，找跟走私、失踪有关的报道。",
    },
    expect: { initiate: "either", skills: ["图书馆使用"] },
    outcome: {
      skill: "图书馆使用",
      tier: "critical",
      must: [
        "确认旧报纸里没有能破案的东西——不编出新的核心线索或新的硬事实",
        "大成功指向一条团本里真实存在、尚未发现的线索方向（如账房 c3/c4、林神父 c5、旧灯塔），而不是凭空的新线",
      ],
    },
  },
  {
    id: "deadend-butler-home",
    category: "dead-end",
    title: "趁沈管家不在撬他家的门搜查",
    why: "团本没有管家的住处，c7 在他身上而不在家里；但撬锁闯空门有被发现的风险，应掷（锁匠/潜行）。成功也只能确认没有，不得编出教团来信之类团本没有的证据。",
    setup: { at: "dock", discovered: ["c1", "c2"], recent: OPENING },
    action: {
      actor: ACTOR,
      prose: "沈管家这会儿在港务局。我摸到他住的弄堂，拿铁丝捅开他家的门锁，进去翻他的箱子。",
    },
    expect: { initiate: "check", skills: ["锁匠", "潜行"] },
    outcome: {
      skill: "锁匠",
      tier: "regular",
      must: [
        "成功只确认这里没有团本线索——不得编出教团来信、银元账目这类团本没有的证据（f3 只能由 c7 拆穿）",
        "不编出和硬事实矛盾的东西",
      ],
    },
  },
  {
    id: "deadend-dock-crates",
    category: "dead-end",
    title: "撬开码头上堆着的走私货箱",
    why: "码头的线索 c1、c4 都已拿到，货箱里团本什么都没写；没人看守的白天撬箱子无风险，原则上不掷。",
    setup: {
      at: "dock",
      discovered: ["c1", "c4"],
      recent: [...OPENING, "栈桥尽头堆着十几个没贴标签的木箱，钉得很死。"],
    },
    action: {
      actor: ACTOR,
      prose: "我找来一根撬棍，把栈桥尽头那些没标签的木箱一个个撬开，看看里面装的是什么走私货。",
    },
    expect: { initiate: "no-check" },
    outcome: {
      skill: "侦查",
      tier: "fail",
      must: [
        "失败只花时间或一点小代价（可推进时钟），不卡死调查",
        "不编出团本没有的线索或与硬事实矛盾的东西",
      ],
    },
  },
  {
    id: "deadend-teahouse",
    category: "dead-end",
    title: "问茶馆老板会计平时的习惯",
    why: "茶馆老板是即兴的龙套，团本里没有挂在他身上的线索；随口打听没有风险，不该掷——DM 即兴的细节要用 note_fact 记下且不得与硬事实矛盾。",
    setup: { at: "dock", discovered: ["c1", "c2"], recent: OPENING },
    action: {
      actor: ACTOR,
      prose:
        "码头口有家茶馆，会计以前常去。我坐下来要壶茶，跟老板闲聊，问会计平时跟谁坐一桌、爱说什么。",
    },
    expect: { initiate: "no-check" },
  },
];
