---
name: cherry-avatar
description: Create, animate, or upgrade a custom transparent animated avatar for a Cherry Agent using native image generation and on-device Skia `.cavatar` packing.
compatibility: Designed for Cherry Studio App in standard mode with a transparent-capable drawing model and tool calling.
license: See LICENSE.txt
metadata:
  author: Cherry Studio
  version: "1.0"
---

# Cherry Avatar

When the user asks to generate, design, or animate a custom avatar for a Cherry Agent, use the native `generate_image`, `avatar_pack`, and `agent_set_avatar` tools (load any deferred ones first via `tool_search`) rather than HTML/CSS/SVG mockups:

1. **Design a tasteful, avatar-first character**: Read the target Agent with `agent_get` (`view: summary`) when an Agent is named. Turn the persona into a distinctive, well-crafted character with cohesive color palette and tactile material (modern designer art-toy, cozy plush creature, crisp anime bust, editorial flat mascot, or pixel portrait — interpret generic "assistant" roles as charming original characters/mascots). Default to a generous close-up head or chunky head-and-shoulders bust with a compact near-1:1 silhouette filling ~85–90% of the square on a clean transparent background so expressions stay large and unmistakable at 48–64px on both light and dark themes (follow the user's framing if they specifically request full-body).
2. **Step 1 — Base character (1 image)**: Call `generate_image` with a square aspect ratio (e.g. `aspectRatio: "1:1"`, `aspectRatio: "ASPECT_1_1"`, or `size: "1024x1024"` per schema), `background: "transparent"`, and `imageResolution: "1K"` when supported. Pass `outputFormat: "png"` only if `"png"` is listed in the schema; otherwise omit `outputFormat` (passing `"svg"` or `"gif"` breaks transparent raster PNG output). Immediately pack it with `avatar_pack(mode: "single")` so the user sees a live interactive preview right away.
3. **Checkpoint before extra quota**: Stop and ask whether the user wants to apply this L1 animated avatar directly, refine the character in chat, or upgrade to an L2 4-expression sheet (+1 image generation). When the user asks to tweak/refine the character, call `generate_image` with `image_ids: [base_image_id]` and the requested change (keeping the same transparent raster settings), then re-pack with `avatar_pack`. Wait for user approval before generating the 2x2 sheet.
4. **Step 2 (optional) — 2x2 Expression Sheet (+1 image)**: Call `generate_image` with `image_ids: [base_image_id]`, matching square aspect ratio, `background: "transparent"`, `imageResolution: "1K"` when supported, and the same `outputFormat` rule. Keep identical character design, lighting, close-up framing, and scale arranged in 4 evenly spaced invisible quadrants with clean transparent gaps: top-left neutral idle, top-right happy closed-eyes smile (blink + success), bottom-left curious thinking, bottom-right lively speaking/active.
5. **Pack & verify**: Call `avatar_pack(mode: "state_sheet")`. Check returned `warnings`; if `opaque_background` or `high_scale_variance` appears, inspect `qaImageId` with `read_file`. Retry generation at most once for broken output; otherwise report caveats honestly.
6. **Apply**: The user can tap the card's Apply button directly, or ask you to apply it — if they ask you to apply it, read fresh `updatedAt` with `agent_get` and pass the packed `.cavatar` `avatarFileId` to `agent_set_avatar`.
