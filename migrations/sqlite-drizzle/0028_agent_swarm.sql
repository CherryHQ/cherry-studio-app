CREATE TABLE `agent_swarm` (
	`id` text PRIMARY KEY NOT NULL,
	`parent_session_id` text NOT NULL,
	`origin_message_id` text,
	`title` text NOT NULL,
	`goal` text NOT NULL,
	`template_id` text,
	`status` text DEFAULT 'active' NOT NULL,
	`coordinator_model_id` text,
	`max_board_history` integer DEFAULT 200 NOT NULL,
	`next_seq` integer DEFAULT 1 NOT NULL,
	`members` text DEFAULT '[]' NOT NULL,
	`artifacts` text DEFAULT '[]' NOT NULL,
	`pending_decisions` text DEFAULT '[]' NOT NULL,
	`summary` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`ended_at` integer,
	FOREIGN KEY (`parent_session_id`) REFERENCES `agent_session`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX `agent_swarm_parent_session_updated_idx` ON `agent_swarm` (`parent_session_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `agent_swarm_status_idx` ON `agent_swarm` (`status`);--> statement-breakpoint
CREATE TABLE `agent_swarm_message` (
	`id` text PRIMARY KEY NOT NULL,
	`swarm_id` text NOT NULL,
	`seq` integer NOT NULL,
	`author` text NOT NULL,
	`text` text NOT NULL,
	`mentions` text DEFAULT '[]' NOT NULL,
	`is_broadcast` integer DEFAULT false NOT NULL,
	`markers` text DEFAULT '[]' NOT NULL,
	`artifacts` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`swarm_id`) REFERENCES `agent_swarm`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `agent_swarm_message_swarm_seq_unique` ON `agent_swarm_message` (`swarm_id`,`seq`);
