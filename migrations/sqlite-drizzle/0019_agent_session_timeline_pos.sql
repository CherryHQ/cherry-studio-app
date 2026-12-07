ALTER TABLE `agent_session_message` ADD `pos` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_session_message` ADD `reply_id` text;--> statement-breakpoint
ALTER TABLE `agent_session` ADD `last_pos` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Each row has one parent, so cycles are unreachable from these roots.
WITH RECURSIVE rooted(id, session_id, depth, user_id) AS (
  SELECT root.id, root.session_id, 0, CASE WHEN root.role = 'user' THEN root.id END
  FROM agent_session_message AS root
  LEFT JOIN agent_session_message AS parent
    ON parent.id = root.parent_id AND parent.session_id = root.session_id
  WHERE parent.id IS NULL
  UNION ALL
  SELECT child.id, child.session_id, rooted.depth + 1,
    CASE WHEN child.role = 'user' THEN child.id ELSE rooted.user_id END
  FROM rooted
  JOIN agent_session_message AS child
    ON child.parent_id = rooted.id AND child.session_id = rooted.session_id
),
-- A component without a root gets depth zero. Resolve its replies separately,
-- stopping at the first user or at a repeated ancestor.
unrooted_ancestors(id, session_id, parent_id, path, user_id) AS (
  SELECT message.id, message.session_id, message.parent_id, '/' || hex(message.id) || '/', NULL
  FROM agent_session_message AS message LEFT JOIN rooted ON rooted.id = message.id
  WHERE message.role = 'assistant' AND rooted.id IS NULL
  UNION ALL
  SELECT ancestor.id, ancestor.session_id, parent.parent_id, ancestor.path || hex(parent.id) || '/',
    CASE WHEN parent.role = 'user' THEN parent.id END
  FROM unrooted_ancestors AS ancestor
  JOIN agent_session_message AS parent
    ON parent.id = ancestor.parent_id AND parent.session_id = ancestor.session_id
  WHERE ancestor.user_id IS NULL AND instr(ancestor.path, '/' || hex(parent.id) || '/') = 0
),
timeline AS (
  SELECT message.id,
    ROW_NUMBER() OVER (
      PARTITION BY message.session_id ORDER BY coalesce(rooted.depth, 0), message.created_at, message.id
    ) AS pos,
    CASE WHEN message.role = 'assistant' THEN coalesce(rooted.user_id, ancestor.user_id) END AS reply_id
  FROM agent_session_message AS message
  LEFT JOIN rooted ON rooted.id = message.id
  LEFT JOIN unrooted_ancestors AS ancestor ON ancestor.id = message.id AND ancestor.user_id IS NOT NULL
)
UPDATE agent_session_message SET pos = timeline.pos, reply_id = timeline.reply_id
FROM timeline WHERE agent_session_message.id = timeline.id;
--> statement-breakpoint
CREATE INDEX `agent_session_message_session_pos_idx` ON `agent_session_message` (`session_id`,`pos`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS agent_session_message_reply_idx
  ON agent_session_message (session_id, reply_id) WHERE reply_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS agent_session_message_pending_reply_idx
  ON agent_session_message (session_id, reply_id, created_at DESC)
  WHERE role = 'assistant' AND status IN ('pending', 'streaming') AND reply_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS agent_session_message_part_approval_requested_idx
  ON agent_session_message_part (session_id, message_id)
  WHERE type = 'dynamic-tool' AND json_valid(payload) = 1
    AND json_extract(payload, '$.state') = 'awaiting-approval';
--> statement-breakpoint
UPDATE agent_session SET last_pos = coalesce((
  SELECT max(pos) FROM agent_session_message WHERE session_id = agent_session.id
), 0);
