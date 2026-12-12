CREATE TABLE `agent_subagent` (
	`id` text PRIMARY KEY NOT NULL,
	`parent_id` text NOT NULL,
	`origin_id` text NOT NULL,
	`call_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`pending` integer NOT NULL,
	`data` text NOT NULL,
	FOREIGN KEY (`parent_id`) REFERENCES `agent_session`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`origin_id`) REFERENCES `agent_session_message`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_subagent_origin_call_idx` ON `agent_subagent` (`origin_id`,`call_id`);--> statement-breakpoint
CREATE INDEX `agent_subagent_parent_idx` ON `agent_subagent` (`parent_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `agent_subagent_pending_idx` ON `agent_subagent` (`pending`,`created_at`);
--> statement-breakpoint
-- The child session is created only after admission. Removing the owning answer also retires its transcript.
CREATE TRIGGER agent_subagent_delete_child AFTER DELETE ON agent_subagent
BEGIN
  DELETE FROM agent_session WHERE id = OLD.id AND id <> OLD.parent_id;
END;
