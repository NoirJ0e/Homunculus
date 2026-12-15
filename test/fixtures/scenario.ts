import type { Scenario } from "../../src/domain/scenario.js";

/**
 * A small but complete scenario that passes every check (ADR-0017): the
 * harbour-master's ledger case. Tests break one property at a time from here.
 *
 *   opening: 码头 (dock), 沈管家 (butler)
 *   R1 core  失踪的是走私船的会计   ← c1 dock/trace, c2 butler/social, c3 office/document
 *   R2 core  教团在旧灯塔献祭       ← c4 office/document, c5 priest/social, c6 lighthouse/trace
 *   R3 bonus 管家收了黑钱           ← c7 butler/social (check: 心理学)
 */
export const SCENARIO: Scenario = {
  title: "雾港账本",
  system: "coc7",
  tone: "1920 年代港口，克系悬疑",
  public: { hook: "港务局的会计失踪三天了。", background: "雾港，走私猖獗。" },
  truth: {
    summary: "会计发现走私账本里记着献给海神的活人，被教团抓去旧灯塔，满月夜献祭。",
    facts: [
      { id: "f1", text: "失踪者是走私船的会计" },
      { id: "f2", text: "教团在旧灯塔献祭" },
      { id: "f3", text: "沈管家收了教团的钱" },
    ],
  },
  revelations: [
    { id: "r1", text: "失踪者是走私船的会计", core: true, facts: ["f1"] },
    { id: "r2", text: "教团在旧灯塔献祭", core: true, facts: ["f2"] },
    { id: "r3", text: "管家收了黑钱", core: false, facts: ["f3"] },
  ],
  clues: [
    {
      id: "c1",
      text: "码头上被撕下的工牌",
      revelation: "r1",
      vector: "trace",
      tier: "core",
      carriers: ["dock"],
      leadsTo: ["office"],
      facts: ["f1"],
    },
    {
      id: "c2",
      text: "管家说漏嘴提到账本",
      revelation: "r1",
      vector: "social",
      tier: "core",
      carriers: ["butler"],
      leadsTo: ["office"],
      facts: ["f1"],
    },
    {
      id: "c3",
      text: "账房里缺页的账本",
      revelation: "r1",
      vector: "document",
      tier: "core",
      carriers: ["office"],
      leadsTo: ["priest"],
      facts: ["f1"],
    },
    {
      id: "c4",
      text: "账本夹页上的灯塔草图",
      revelation: "r2",
      vector: "document",
      tier: "core",
      carriers: ["office", "dock"],
      leadsTo: ["lighthouse"],
      facts: ["f2"],
    },
    {
      id: "c5",
      text: "神父提到满月夜的钟声",
      revelation: "r2",
      vector: "social",
      tier: "core",
      carriers: ["priest"],
      leadsTo: ["lighthouse"],
      facts: ["f2"],
    },
    {
      id: "c6",
      text: "灯塔石阶上的血迹",
      revelation: "r2",
      vector: "trace",
      tier: "core",
      carriers: ["lighthouse"],
      leadsTo: [],
      facts: ["f2"],
    },
    {
      id: "c7",
      text: "管家袖口里的银元",
      revelation: "r3",
      vector: "social",
      tier: "bonus",
      carriers: ["butler"],
      leadsTo: [],
      facts: ["f3"],
      check: "心理学",
    },
    {
      id: "c8",
      text: "渔夫送来的灯塔传闻",
      revelation: "r2",
      vector: "proactive",
      tier: "core",
      carriers: ["p1"],
      leadsTo: ["lighthouse"],
      facts: ["f2"],
    },
    {
      id: "c9",
      text: "警探带来会计的身份",
      revelation: "r1",
      vector: "proactive",
      tier: "core",
      carriers: ["p2"],
      leadsTo: ["office"],
      facts: ["f1"],
    },
  ],
  npcs: [
    {
      id: "butler",
      name: "沈管家",
      motive: "保住饭碗",
      resources: "钥匙",
      secret: "收了教团的钱",
      knows: ["f1", "c2"],
      lies: [
        {
          about: "f3",
          cover: "我在码头干了二十年，教团的人我一个不认识，那天夜里我在家睡觉。",
          why: "怕丢命",
          exposedBy: ["c7"],
        },
      ],
      reactsTo: [{ trigger: "被问到账本", action: "去灯塔报信" }],
      onDeath: { remains: "口袋里的便条", moves: { c2: "office" } },
    },
    {
      id: "priest",
      name: "林神父",
      motive: "赎罪",
      resources: "教堂",
      secret: "曾是教团成员",
      knows: ["f2"],
      lies: [],
      reactsTo: [],
      onDeath: { remains: "忏悔录", moves: { c5: "lighthouse" } },
    },
  ],
  locations: [
    {
      id: "dock",
      name: "码头",
      description: "雾里的栈桥",
      onDestroyed: { remains: "焦黑的木桩", moves: { c1: "butler" } },
    },
    {
      id: "office",
      name: "账房",
      description: "港务局二楼",
      onDestroyed: { remains: "烧剩的残页", moves: { c3: "butler", c4: "priest" } },
    },
    {
      id: "lighthouse",
      name: "旧灯塔",
      description: "废弃多年",
      onDestroyed: { remains: "倒塌的石阶", moves: { c6: "priest" } },
    },
  ],
  clocks: [
    {
      id: "ritual",
      name: "满月献祭",
      segments: [
        { text: "教团备齐祭品", consequence: "又一个渔夫失踪", clues: ["c8"] },
        { text: "满月升起", consequence: "会计被献祭，海上起雾", clues: [] },
      ],
    },
  ],
  proactive: [
    { id: "p1", trigger: "stall", when: "停滞 3 拍", who: "老渔夫", delivers: ["c8"] },
    { id: "p2", trigger: "gap", when: "迟迟不知道失踪者身份", who: "陈警探", delivers: ["c9"] },
  ],
  horror: [{ id: "h1", text: "灯塔里一排空着的铁笼", at: "lighthouse" }],
  endings: [
    { id: "e1", text: "救下会计，灯塔崩塌", requires: ["r1", "r2"], bad: false },
    { id: "e2", text: "满月夜，雾港被大雾吞没", requires: [], bad: true, clock: "ritual" },
  ],
  opening: ["dock", "butler"],
};
