---
name: cherry-avatar
description: Create, animate, or upgrade a custom animated avatar for a Cherry Agent using native image generation and on-device Skia `.cavatar` packing (supports both native transparent and solid-backdrop drawing models).
compatibility: Designed for Cherry Studio App in standard mode with a model that supports tool calling.
license: See LICENSE.txt
metadata:
  author: Cherry Studio
  version: "1.1"
---

# Cherry Avatar

When the user asks to generate, design, or animate a custom avatar for a Cherry Agent, use the native `generate_image`, `avatar_pack`, and `agent_set_avatar` tools (load any deferred ones first via `tool_search`) rather than HTML/CSS/SVG mockups:

1. **Design a tasteful, avatar-first character**: Read the target Agent with `agent_get` (`view: summary`) when an Agent is named. Turn the persona into a distinctive, well-crafted character with cohesive color palette and tactile material (modern designer art-toy, cozy plush creature, crisp anime bust, editorial flat mascot, or pixel portrait — interpret generic "assistant" roles as charming original characters/mascots). Default to a generous close-up head or chunky head-and-shoulders bust with a compact near-1:1 silhouette filling ~85–90% of the square so expressions stay large and unmistakable at 48–64px on both light and dark themes (follow the user's framing if they specifically request full-body).
2. **Step 1 — Base character (1 image, cheapest L1-first flow)**: Call `generate_image` with a square aspect ratio (e.g. `aspectRatio: "1:1"`, `aspectRatio: "ASPECT_1_1"`, or `size: "1024x1024"` per schema) and `imageResolution: "1K"` when supported.
   - If the `generate_image` schema allows `background: "transparent"`: pass `background: "transparent"`. Pass `outputFormat: "png"` only if `"png"` is listed in the schema; otherwise omit `outputFormat` (passing `"svg"` or `"gif"` breaks transparent raster PNG output).
   - If the drawing model does **not** expose `background: "transparent"`: request a **clean, flat, solid high-contrast studio background** (e.g., pure white or a uniform solid color contrasting the character — no shadows, gradients, props, frames, or checkerboard patterns).
   - Immediately pack the image with `avatar_pack(mode: "single", background_removal: "auto")` so the user sees a live interactive `.cavatar` preview card right away.
3. **Cutout retuning before regenerating**: Check `cutoutMethod` and `warnings` returned by `avatar_pack`. If edges show halo/clipping or `opaque_background` appears, re-run `avatar_pack` on the **same** `base_image_id` with an adjusted `backdrop_tolerance` (10–95, default 38) or `background_removal: "solid_backdrop"` before spending another image generation. Inspect `qaImageId` with `read_file` when returned.
4. **Checkpoint before extra quota**: Stop after packing L1 and ask whether the user wants to apply this avatar directly (or tweak motion preset / frame style right on the card), refine the character in chat, or upgrade to an L2 4-expression sheet (+1 image generation, when `image_ids` is supported). Wait for user approval before generating the 2x2 sheet.
5. **Step 2 (optional) — 2x2 Expression Sheet (+1 image)**: Call `generate_image` with `image_ids: [base_image_id]`, matching square aspect ratio, matching background setting (transparent or matching clean flat solid backdrop), and `imageResolution: "1K"` when supported. Keep identical character design, lighting, close-up framing, and scale arranged in 4 evenly spaced invisible quadrants with clean gaps: top-left neutral idle, top-right happy closed-eyes smile (blink + success), bottom-left curious thinking, bottom-right lively speaking/active.
6. **Pack & verify**: Call `avatar_pack(mode: "state_sheet", background_removal: "auto")`. Inspect `qaImageId` with `read_file` if returned; retune `backdrop_tolerance` if needed, or retry generation at most once for broken output. Otherwise report caveats honestly.
7. **Apply**: The user can tap **Set as avatar** directly on the card, or ask you to apply it — if they ask you to apply it, read fresh `updatedAt` with `agent_get` and pass the packed `.cavatar` `avatarFileId` to `agent_set_avatar`.
