ALTER TABLE `creation` RENAME TO `painting_node`;
--> statement-breakpoint
DROP INDEX `creation_order_key_idx`;
--> statement-breakpoint
DROP INDEX `creation_board_id_idx`;
--> statement-breakpoint
DROP INDEX `creation_board_kind_idx`;
--> statement-breakpoint
CREATE INDEX `painting_node_order_key_idx` ON `painting_node` (`order_key`);--> statement-breakpoint
CREATE INDEX `painting_node_board_id_idx` ON `painting_node` (`board_id`);--> statement-breakpoint
CREATE INDEX `painting_node_board_kind_idx` ON `painting_node` (`board_id`,`kind`);--> statement-breakpoint
CREATE TABLE `creation` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`provider_id` text NOT NULL,
	`model_id` text,
	`prompt` text NOT NULL,
	`order_key` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `creation_order_key_idx` ON `creation` (`order_key`);
--> statement-breakpoint
CREATE TABLE `creation_file_ref` (
	`id` text PRIMARY KEY NOT NULL,
	`file_entry_id` text NOT NULL,
	`source_id` text NOT NULL,
	`role` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`file_entry_id`) REFERENCES `file_entry`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_id`) REFERENCES `creation`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "crfr_role_check" CHECK("creation_file_ref"."role" IN ('input', 'output'))
);
--> statement-breakpoint
CREATE INDEX `crfr_entry_id_idx` ON `creation_file_ref` (`file_entry_id`);--> statement-breakpoint
CREATE INDEX `crfr_source_id_idx` ON `creation_file_ref` (`source_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `crfr_unique_idx` ON `creation_file_ref` (`file_entry_id`,`source_id`,`role`);--> statement-breakpoint
-- Keep pending jobs, failed attempts and incomplete legacy snapshots on the
-- painting board. An orphaned or malformed snapshot must not abort an upgrade
-- or silently lose its missing-file placeholders.
INSERT INTO creation (id, kind, provider_id, model_id, prompt, order_key, created_at, updated_at)
SELECT n.id, n.kind, n.provider_id, n.model_id, n.prompt, n.order_key, n.created_at, n.updated_at
FROM painting_node AS n
WHERE n.kind IN ('image', 'video')
  AND (n.status IS NULL OR n.status = 'succeeded')
  AND CASE WHEN json_valid(n.files) THEN
    json_type(n.files, '$.input') = 'array'
    AND json_type(n.files, '$.output') = 'array'
    AND json_array_length(n.files, '$.output') > 0
    AND NOT EXISTS (
      SELECT 1 FROM (
        SELECT type, value FROM json_each(n.files, '$.input')
        UNION ALL SELECT type, value FROM json_each(n.files, '$.output')
      ) AS member
      LEFT JOIN file_entry AS f ON f.id = member.value
      WHERE member.type <> 'text' OR f.id IS NULL
    )
  ELSE 0 END;
--> statement-breakpoint
WITH members AS (
  SELECT n.id, 'input' AS role, m.value AS file_id
  FROM painting_node AS n JOIN creation AS c ON c.id = n.id,
       json_each(CASE WHEN json_valid(n.files) THEN n.files END, '$.input') AS m
  UNION
  SELECT n.id, 'output', m.value
  FROM painting_node AS n JOIN creation AS c ON c.id = n.id,
       json_each(CASE WHEN json_valid(n.files) THEN n.files END, '$.output') AS m
)
INSERT INTO creation_file_ref (id, file_entry_id, source_id, role, created_at, updated_at)
SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) ||
             '-8' || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6))),
       m.file_id, m.id, m.role, c.created_at, c.updated_at
FROM members AS m JOIN creation AS c ON c.id = m.id;
--> statement-breakpoint
-- The legacy arrays retain presentation order for the painting UI only.
-- A receipt's live membership is always read from creation_file_ref.
UPDATE painting_node
SET status = 'succeeded'
WHERE status IS NULL AND id IN (SELECT id FROM creation);
