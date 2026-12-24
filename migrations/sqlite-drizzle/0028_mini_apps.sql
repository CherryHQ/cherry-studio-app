CREATE TABLE `mini_app_grant` (
	`id` text PRIMARY KEY NOT NULL,
	`app_id` text NOT NULL,
	`permission` text NOT NULL,
	`granted_version` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`app_id`) REFERENCES `mini_app`(`app_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mag_app_permission_unique_idx` ON `mini_app_grant` (`app_id`,`permission`);--> statement-breakpoint
CREATE TABLE `mini_app_installation` (
	`app_id` text PRIMARY KEY NOT NULL,
	`version` text NOT NULL,
	`content_hash` text NOT NULL,
	`source` text NOT NULL,
	`source_url` text,
	`source_origin` text,
	`source_origin_cn` text,
	`manifest_json` text NOT NULL,
	`consented_declared_json` text NOT NULL,
	`ai_model_id` text,
	`ai_quick_model_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`package_key` text NOT NULL,
	`data_key` text NOT NULL,
	`local_source_json` text,
	`icon_data_url` text,
	`package_size_bytes` integer NOT NULL,
	`package_updated_at` integer NOT NULL,
	FOREIGN KEY (`app_id`) REFERENCES `mini_app`(`app_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "mai_source_consistency" CHECK(("mini_app_installation"."source" = 'file' and "mini_app_installation"."source_url" is null and "mini_app_installation"."source_origin" is null and "mini_app_installation"."source_origin_cn" is null) or ("mini_app_installation"."source" = 'url' and "mini_app_installation"."source_url" is not null and "mini_app_installation"."source_origin" is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mini_app_installation_packageKey_unique` ON `mini_app_installation` (`package_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `mini_app_installation_dataKey_unique` ON `mini_app_installation` (`data_key`);--> statement-breakpoint
CREATE TABLE `mini_app_record` (
	`app_id` text NOT NULL,
	`collection` text NOT NULL,
	`id` text NOT NULL,
	`data` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`app_id`, `collection`, `id`),
	FOREIGN KEY (`app_id`) REFERENCES `mini_app`(`app_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "mini_app_record_object" CHECK(json_valid("mini_app_record"."data") AND json_type("mini_app_record"."data") = 'object')
);
--> statement-breakpoint
CREATE TABLE `mini_app_storage` (
	`app_id` text NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL,
	PRIMARY KEY(`app_id`, `key`),
	FOREIGN KEY (`app_id`) REFERENCES `mini_app`(`app_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `mini_app` (
	`app_id` text PRIMARY KEY NOT NULL,
	`kind` text DEFAULT 'app' NOT NULL,
	`name` text NOT NULL,
	`url` text NOT NULL,
	`status` text DEFAULT 'enabled' NOT NULL,
	`order_key` text NOT NULL,
	`last_opened_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
