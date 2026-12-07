CREATE TABLE `creation_board` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`focus_creation_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `creation_board` (`id`, `title`, `focus_creation_id`, `created_at`, `updated_at`)
SELECT `id`, `title`, `focus_painting_id`, `created_at`, `updated_at` FROM `painting_board`;
--> statement-breakpoint
CREATE TABLE `creation` (
	`id` text PRIMARY KEY NOT NULL,
	`board_id` text NOT NULL,
	`kind` text DEFAULT 'image' NOT NULL,
	`provider_id` text NOT NULL,
	`model_id` text,
	`mode` text,
	`prompt` text NOT NULL,
	`brief` text,
	`params` text DEFAULT '{}' NOT NULL,
	`annotations` text,
	`files` text DEFAULT '{"input":[],"output":[]}' NOT NULL,
	`canvas_x` real,
	`canvas_y` real,
	`canvas_w` real,
	`status` text,
	`group_id` text,
	`order_key` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`board_id`) REFERENCES `creation_board`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `creation` (
	`id`,
	`board_id`,
	`kind`,
	`provider_id`,
	`model_id`,
	`mode`,
	`prompt`,
	`brief`,
	`params`,
	`annotations`,
	`files`,
	`canvas_x`,
	`canvas_y`,
	`canvas_w`,
	`status`,
	`group_id`,
	`order_key`,
	`created_at`,
	`updated_at`
)
SELECT
	`id`,
	`board_id`,
	'image',
	`provider_id`,
	`model_id`,
	NULL,
	`prompt`,
	`brief`,
	'{}',
	NULL,
	`files`,
	NULL,
	NULL,
	NULL,
	CASE WHEN json_valid(`files`) AND json_type(`files`, '$.output') = 'array' AND json_array_length(`files`, '$.output') > 0 THEN 'succeeded' ELSE NULL END,
	NULL,
	`order_key`,
	`created_at`,
	`updated_at`
FROM `painting`;
--> statement-breakpoint
DROP TABLE `painting`;
--> statement-breakpoint
DROP TABLE `painting_board`;
--> statement-breakpoint
CREATE INDEX `creation_order_key_idx` ON `creation` (`order_key`);
--> statement-breakpoint
CREATE INDEX `creation_board_id_idx` ON `creation` (`board_id`);
--> statement-breakpoint
CREATE INDEX `creation_board_kind_idx` ON `creation` (`board_id`, `kind`);