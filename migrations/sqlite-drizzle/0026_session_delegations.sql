ALTER TABLE `agent_session_message` ADD `delegations` text;--> statement-breakpoint
CREATE INDEX `agent_session_message_delegations_idx` ON `agent_session_message` (`session_id`) WHERE "agent_session_message"."delegations" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `agent_session_message_delegations_pending_idx` ON `agent_session_message` (`session_id`) WHERE json_extract("agent_session_message"."delegations", '$.pending') = 1;--> statement-breakpoint
ALTER TABLE `agent_session` ADD `owner_session_id` text REFERENCES agent_session(id) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE `agent_session` ADD `spawn_message_id` text;--> statement-breakpoint
ALTER TABLE `agent_session` ADD `spawn_tool_call_id` text;--> statement-breakpoint
CREATE INDEX `agent_session_owner_idx` ON `agent_session` (`owner_session_id`) WHERE "agent_session"."owner_session_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `agent_session_spawn_uniq` ON `agent_session` (`spawn_message_id`,`spawn_tool_call_id`) WHERE "agent_session"."spawn_message_id" IS NOT NULL;--> statement-breakpoint
CREATE TRIGGER agent_session_delete_spawned AFTER DELETE ON agent_session_message
WHEN OLD.delegations IS NOT NULL
BEGIN
  DELETE FROM agent_session WHERE owner_session_id = OLD.session_id AND spawn_message_id = OLD.id;
END;
