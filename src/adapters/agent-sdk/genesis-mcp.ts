import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { RuleSystem } from "../../domain/campaign.js";
import { RULE_SYSTEMS, ruleSystem } from "../../rules/index.js";
import {
  createSdkMcpServer,
  tool,
  type McpSdkServerConfigWithInstance,
  type SdkMcpToolDefinition,
} from "@anthropic-ai/claude-agent-sdk";
import type { CampaignStore } from "../../ports/campaign-store.js";
import { campaignId, type CampaignId } from "../../domain/ids.js";
import { genesisCampaign } from "../../genesis/campaign-genesis.js";

/**
 * genesis-mcp.ts — the concierge's campaign-genesis tool (ADR-0011, closing the
 * gap #28's live e2e surfaced: without this the AIDM only saw a Discord category
 * id as "campaign" and narrated off-theme content).
 *
 * `genesis_campaign` takes the chatted-out CampaignSeed, runs the deterministic
 * `genesisCampaign` distiller, and PERSISTS the resulting bible via the injected
 * {@link CampaignStore} port under a FRESH campaign id it mints (ADR-0014: no
 * Discord category to borrow one from), then tells `onCreated` so the caller can
 * record the owner/title and navigate the page. The AIDM reads the bible back.
 *
 * #32: the store is now the file-backed CampaignStore (ADR-0012), so campaign
 * context survives a restart — the bible lands on disk, not just in memory.
 *
 * Purity: adapter ring; imports only the port + genesis + domain types, never
 * src/engine/. AIDM stays read-only (ADR-0002); this is the concierge write seam.
 */
/** What the concierge settled with the player about the scenario (ADR-0017):
 *  a 母本 from the library, or a new one written from the seed. */
export type ScenarioChoice =
  | { readonly libraryId: string }
  | { readonly fresh: true; readonly mode: "quick" | "full" };

/** A library 母本 as the concierge lists it (no secrets: title + premise). */
export interface LibraryListing {
  readonly id: string;
  readonly title: string;
  readonly premise: string;
}

/** Which systems ask for a field, and how (#129). */
const fieldAsk = (key: "levelBand" | "era") =>
  RULE_SYSTEMS.flatMap((r) =>
    r.genesisFields
      .filter((f) => f.key === key)
      .map((f) => `${r.shortLabel}${f.required ? "必填" : "可选"}：${f.ask}`),
  ).join("；") || "（目前没有系统需要）";

const systemEnum = z.enum(RULE_SYSTEMS.map((r) => r.id) as [RuleSystem, ...RuleSystem[]]);

export function genesisTools(
  store: CampaignStore,
  onCreated: (
    campaign: CampaignId,
    seed: { premise: string; tone: string; desiredClimax: string },
    choice: ScenarioChoice,
    spoiler: boolean,
  ) => void = () => {},
  listLibrary: (system: RuleSystem) => readonly LibraryListing[] = () => [],
): SdkMcpToolDefinition<any>[] {
  return [
    tool(
      "list_scenarios",
      "列出母本库里这个规则系统已有的团本（标题 + 一句话前提），用来问玩家要不要用现成的。",
      { system: systemEnum },
      async (args) => {
        // #130 — a system without prep has no library; say so plainly.
        const r = ruleSystem(args.system);
        const list = listLibrary(r.id);
        return {
          content: [
            {
              type: "text",
              text: !r.capabilities.prep
                ? `${r.shortLabel} 的团暂时不用团本，按战役大纲推进；不用问玩家团本的事。`
                : list.length === 0
                  ? "母本库是空的。"
                  : list.map((e) => `- ${e.id}：《${e.title}》—— ${e.premise}`).join("\n"),
            },
          ],
        };
      },
    ),
    tool(
      "genesis_campaign",
      "把聊好的 CampaignSeed 展开成战役并登记，玩家的页面会随即跳到这场团。玩家确认之后调用一次。scenarioId 填母本库里选中的团本 id；不填就按这些字段新做一本（在后台备团，要几分钟）。规则系统要求的字段（见各参数说明）必须带上。",
      {
        premise: z.string(),
        tone: z.string(),
        desiredClimax: z.string(),
        system: systemEnum,
        // #129 — fields a system asks for (the system says which are required).
        minLevel: z.number().optional().describe(fieldAsk("levelBand")),
        maxLevel: z.number().optional(),
        era: z.string().optional().describe(fieldAsk("era")),
        scenarioId: z.string().optional(),
        prepMode: z
          .enum(["quick", "full"])
          .optional()
          .describe(
            "新做团本时：quick 快速（几分钟），full 完整（专家组 + 刁民红队，半小时到一小时）",
          ),
        spoiler: z
          .boolean()
          .optional()
          .describe("团主要看全本（剧透）；默认 false，团主和队友一起当玩家"),
      },
      async (args) => {
        const missing = ruleSystem(args.system)
          .genesisFields.filter((f) => f.required)
          .filter((f) =>
            f.key === "levelBand"
              ? args.minLevel === undefined || args.maxLevel === undefined
              : !args.era?.trim(),
          );
        if (args.scenarioId && !ruleSystem(args.system).capabilities.prep)
          return {
            content: [
              {
                type: "text" as const,
                text: `${ruleSystem(args.system).shortLabel} 的团不用团本，去掉 scenarioId 再建。`,
              },
            ],
            isError: true,
          };
        if (missing.length > 0)
          return {
            content: [
              {
                type: "text" as const,
                text: `还不能建团：${ruleSystem(args.system).shortLabel} 还需要 ${missing.map((f) => f.ask).join("；")}`,
              },
            ],
            isError: true,
          };
        const bible = genesisCampaign({
          premise: args.premise,
          tone: args.tone,
          desiredClimax: args.desiredClimax,
          system: args.system,
          ...(args.minLevel !== undefined &&
            args.maxLevel !== undefined && { levelBand: [args.minLevel, args.maxLevel] as const }),
          ...(args.era?.trim() && { era: args.era.trim() }),
        });
        const id = campaignId(randomUUID().slice(0, 8));
        store.set(id, bible);
        onCreated(
          id,
          { premise: args.premise, tone: args.tone, desiredClimax: args.desiredClimax },
          args.scenarioId
            ? { libraryId: args.scenarioId }
            : { fresh: true, mode: args.prepMode ?? "quick" },
          args.spoiler ?? false,
        );
        return {
          content: [
            {
              type: "text",
              text: `campaign ${id} 已展开并登记（${bible.milestones.length} 个里程碑），玩家的页面已跳转过去`,
            },
          ],
        };
      },
    ),
  ];
}

/** Build the concierge's in-process campaign-genesis MCP server. */
export function createGenesisMcpServer(
  store: CampaignStore,
  onCreated?: Parameters<typeof genesisTools>[1],
  listLibrary?: (system: RuleSystem) => readonly LibraryListing[],
): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({
    name: "genesis",
    version: "0.1.0",
    tools: genesisTools(store, onCreated, listLibrary),
  });
}
