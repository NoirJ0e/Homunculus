import { randomUUID } from "node:crypto";
import { z } from "zod";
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
export function genesisTools(
  store: CampaignStore,
  onCreated: (campaign: CampaignId, premise: string) => void = () => {},
): SdkMcpToolDefinition<any>[] {
  return [
    tool(
      "genesis_campaign",
      "把聊好的 CampaignSeed 展开成战役（确定性 genesis）并登记，返回新战役的 id；玩家的页面会随即跳到这场团。玩家确认五个字段后调用一次。",
      {
        premise: z.string(),
        tone: z.string(),
        desiredClimax: z.string(),
        minLevel: z.number(),
        maxLevel: z.number(),
        system: z.enum(["coc7", "dnd5e"]),
      },
      async (args) => {
        const bible = genesisCampaign({
          premise: args.premise,
          tone: args.tone,
          desiredClimax: args.desiredClimax,
          levelBand: [args.minLevel, args.maxLevel],
          system: args.system,
        });
        const id = campaignId(randomUUID().slice(0, 8));
        store.set(id, bible);
        onCreated(id, args.premise);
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
  onCreated?: (campaign: CampaignId, premise: string) => void,
): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({
    name: "genesis",
    version: "0.1.0",
    tools: genesisTools(store, onCreated),
  });
}
