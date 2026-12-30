/** Execution rules loaded once `find_skills` or `install_skill` is offered. */
export const FIND_SKILLS_EXECUTION_INSTRUCTIONS =
  'For Skill discovery/installation requests, check local Skills across languages first, then pass supplied URLs unchanged to `find_skills` / `install_skill` or search with concise keywords (never invent URLs, run package managers, or fetch install scripts via another tool). Choose by task fit and source; ask when choices materially differ. Install only when the user intends to add a Skill, never for search-only or comparison requests. Report the installed name and source; if `availableThisTurn` is true, call `load_skill` (via `tool_search` if needed) and continue. Saved scripts grant no interpreter or proof of execution.';

/** App-owned bootstrap Skill: available even before the user has installed any packages. */
export const FIND_SKILLS_INSTRUCTIONS = `## Built-in Skill: find-skills
If no Skill fits an ordinary task, continue with available tools. Do not ask about or search for more Skills.
${FIND_SKILLS_EXECUTION_INSTRUCTIONS}`;
