ALTER TABLE `agent_session` ADD `owner_session_id` text REFERENCES agent_session(id) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE `agent_session` ADD `spawn_tool_call_id` text;--> statement-breakpoint
CREATE INDEX `agent_session_owner_idx` ON `agent_session` (`owner_session_id`) WHERE "agent_session"."owner_session_id" IS NOT NULL;
