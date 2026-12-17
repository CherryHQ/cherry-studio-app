CREATE TABLE `mini_app` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`icon` text DEFAULT 'sparkles' NOT NULL,
	`tone` text DEFAULT 'indigo' NOT NULL,
	`pinned_to_more` integer DEFAULT false NOT NULL,
	`source_file_entry_id` text,
	`source_filename` text,
	`current_version` integer DEFAULT 1 NOT NULL,
	`latest_html_hash` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `mini_app_pinned_updated_idx` ON `mini_app` (`pinned_to_more`,`updated_at`);--> statement-breakpoint
CREATE INDEX `mini_app_source_file_idx` ON `mini_app` (`source_file_entry_id`);--> statement-breakpoint
CREATE TABLE `mini_app_version` (
	`id` text PRIMARY KEY NOT NULL,
	`app_id` text NOT NULL,
	`version` integer NOT NULL,
	`html` text NOT NULL,
	`html_hash` text NOT NULL,
	`summary` text DEFAULT '' NOT NULL,
	`source_file_entry_id` text,
	`restored_from_version` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`app_id`) REFERENCES `mini_app`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mini_app_version_app_version_uniq` ON `mini_app_version` (`app_id`,`version`);--> statement-breakpoint
CREATE INDEX `mini_app_version_app_created_idx` ON `mini_app_version` (`app_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `mini_app_kv` (
	`app_id` text NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`app_id`, `key`),
	FOREIGN KEY (`app_id`) REFERENCES `mini_app`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `mini_app_table_row` (
	`app_id` text NOT NULL,
	`table_name` text NOT NULL,
	`row_id` text NOT NULL,
	`data` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`app_id`, `table_name`, `row_id`),
	FOREIGN KEY (`app_id`) REFERENCES `mini_app`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `mini_app_table_row_app_table_updated_idx` ON `mini_app_table_row` (`app_id`,`table_name`,`updated_at`);--> statement-breakpoint
CREATE TABLE `mini_app_mutation_log` (
	`id` text PRIMARY KEY NOT NULL,
	`app_id` text NOT NULL,
	`actor` text NOT NULL,
	`summary` text NOT NULL,
	`op` text NOT NULL,
	`inverse` text NOT NULL,
	`undone_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`app_id`) REFERENCES `mini_app`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `mini_app_mutation_log_app_created_idx` ON `mini_app_mutation_log` (`app_id`,`created_at`);
