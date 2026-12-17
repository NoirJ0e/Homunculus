import type { BookModule, Vocabulary } from "../types.js";

/** What CoC's prompts call things (#134). */
export const coc7Vocabulary: Vocabulary = {
  character: "调查员",
  pursuit: "查案",
  host: "KP",
  module: "调查模组",
  genre: "克系恐怖",
};

/**
 * CoC's books (#134): set in the 1920s unless said otherwise, and each one
 * plants its horror — 3–4 beats on its people and places, with the sanity
 * they cost.
 */
export const coc7Books: BookModule = {
  defaultEra: "1920 年代",
  sections: [
    {
      key: "horror",
      label: "恐怖时刻",
      hint: "3–4 个预埋的难忘场面，挂在某个节点上。",
      craft:
        "埋 3–4 个难忘的恐怖时刻，挂在具体的节点上。恐惧来自「明知危险也得去」，不靠突然惊吓。",
      brief:
        "埋 3–4 个难忘的恐怖时刻，挂在具体的人物或地点上；写清理智损失（如 0/1D3）。恐惧来自「明知危险也得去」，不靠突然惊吓。",
      patch: "恐怖时刻的理智损失",
      flaw: "恐怖时刻不吓人",
    },
  ],
};
