# live-realdm 复跑（2026-12-12，#72 之后，手机经 Tailscale 旁观）

真 AIDM（自驱 `dmQueryStream`）+ 真 NPC LLM ×3 + BCDice + Web 基底，旁观页绑在 Tailscale 地址（`HOST`，#73），手机实时围观。

## 结论

- ✅ 链路通：DM 自驱叙事 → nominate 串行点名 → call_check → NPC 自己掷 → BCDice 结算 → 叙事；本轮点完后 `advance_milestone` → m2。DM stream 118 条，场景上屏 42 条，退出码 0。
- ✅ 旁观页在手机上实时可看（新的移动端布局 + 深/亮色）。
- ❌ **发现机械域 bug**：4 次检定里 3 次是 `CC<=0`，必败。
  - DM 喊了非标准技能名「目击」（CoC7 标准名为「侦查」/Spot Hidden）→ 卡上查不到；
  - 「神秘学」是真技能但卡上没写 → 查不到；
  - 查不到的技能被当作 0，而 CoC7 应回退到技能基础值（侦查 25、神秘学 5 …）。
  - 7 月那次 DM 喊的是「侦查」所以没暴露。生产卡也不会列全技能，属真 bug，另开 issue 跟进。

## 检定摘录

- ↩️ npc-tiequan 掷 目击：CC<=0 → 1 → 失败（目击）
- ↩️ npc-tiequan 掷 聆听：CC<=45 → 77 → 失败（聆听）
- ↩️ npc-tiequan 掷 目击：CC<=0 → 4 → 失败（目击）
- ↩️ npc-zhoushen 掷 神秘学：CC<=0 → 2 → 失败（神秘学）

## 尾部
```
⏰ 6分钟到，停止观察（DM query 仍可继续）。

DM stream 消息数=118；里程碑游标=m2
📨 场景实际消息条数=42

[exited with code 0]
```
