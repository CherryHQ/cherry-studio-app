ALTER TABLE `agent_session` ADD `root_session_id` text;--> statement-breakpoint
ALTER TABLE `agent_session` ADD `family_last_activity_at` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `agent_session_root_agent_family_activity_idx` ON `agent_session` (`forked_from_session_id`,`agent_id`,`family_last_activity_at`,`id`);--> statement-breakpoint
CREATE INDEX `agent_session_root_family_activity_idx` ON `agent_session` (`forked_from_session_id`,`family_last_activity_at`,`id`);--> statement-breakpoint
CREATE INDEX `agent_session_root_session_activity_idx` ON `agent_session` (`root_session_id`,`last_activity_at`);--> statement-breakpoint
CREATE INDEX `fe_library_file_deleted_at_idx` ON `file_entry` (`library_file_id`,`deleted_at`);--> statement-breakpoint
CREATE INDEX `library_file_deleted_folder_updated_id_idx` ON `library_file` (`deleted_at`,`folder_id`,`updated_at`,`id`);--> statement-breakpoint
WITH RECURSIVE rooted(id, root_id) AS (
  SELECT id, id FROM agent_session WHERE forked_from_session_id IS NULL
  UNION
  SELECT child.id, rooted.root_id
  FROM rooted JOIN agent_session AS child ON child.forked_from_session_id = rooted.id
)
UPDATE agent_session
SET root_session_id = coalesce((SELECT root_id FROM rooted WHERE rooted.id = agent_session.id), id);
--> statement-breakpoint
UPDATE agent_session
SET family_last_activity_at = (
  SELECT max(member.last_activity_at) FROM agent_session AS member
  WHERE member.root_session_id = agent_session.id
)
WHERE forked_from_session_id IS NULL;
--> statement-breakpoint
CREATE TRIGGER agent_session_family_ai
AFTER INSERT ON agent_session
BEGIN
  -- Backup copies can insert descendants before their parent. Adopt any waiting
  -- subtree along with the new row and discard the copied family aggregates.
  UPDATE agent_session
  SET root_session_id = family.root_id,
      family_last_activity_at = CASE WHEN id = family.root_id THEN last_activity_at ELSE 0 END
  FROM (
    SELECT coalesce(
      (SELECT root_session_id FROM agent_session WHERE id = NEW.forked_from_session_id),
      NEW.id
    ) AS root_id
  ) AS family
  WHERE id IN (
    WITH RECURSIVE subtree(id) AS (
      SELECT NEW.id
      UNION
      SELECT child.id FROM subtree
      JOIN agent_session AS child ON child.forked_from_session_id = subtree.id
    )
    SELECT id FROM subtree
  );

  UPDATE agent_session
  SET family_last_activity_at = max(family_last_activity_at, NEW.last_activity_at, (
    SELECT max(member.last_activity_at) FROM agent_session AS member
    WHERE member.root_session_id = agent_session.id
  ))
  WHERE id = (SELECT root_session_id FROM agent_session WHERE id = NEW.id);
END;
--> statement-breakpoint
CREATE TRIGGER agent_session_family_au_activity
AFTER UPDATE OF last_activity_at ON agent_session
WHEN NEW.last_activity_at != OLD.last_activity_at
BEGIN
  UPDATE agent_session
  SET family_last_activity_at = coalesce((
    SELECT max(member.last_activity_at) FROM agent_session AS member
    WHERE member.root_session_id = coalesce(NEW.root_session_id, NEW.id)
  ), 0)
  WHERE id = coalesce(NEW.root_session_id, NEW.id);
END;
--> statement-breakpoint
CREATE TRIGGER agent_session_family_au_fork
AFTER UPDATE OF forked_from_session_id ON agent_session
WHEN NEW.forked_from_session_id IS NOT OLD.forked_from_session_id
BEGIN
  UPDATE agent_session
  SET root_session_id = coalesce(
        (SELECT root_session_id FROM agent_session WHERE id = NEW.forked_from_session_id),
        NEW.id
      ),
      family_last_activity_at = 0
  WHERE id IN (
    WITH RECURSIVE subtree(id) AS (
      SELECT NEW.id
      UNION
      SELECT child.id FROM subtree
      JOIN agent_session AS child ON child.forked_from_session_id = subtree.id
    )
    SELECT id FROM subtree
  );

  UPDATE agent_session
  SET family_last_activity_at = coalesce((
    SELECT max(member.last_activity_at) FROM agent_session AS member
    WHERE member.root_session_id = agent_session.id
  ), 0)
  WHERE id IN (OLD.root_session_id, (SELECT root_session_id FROM agent_session WHERE id = NEW.id));
END;
--> statement-breakpoint
CREATE TRIGGER agent_session_family_ad
AFTER DELETE ON agent_session
BEGIN
  -- Repair any detached children still carrying the deleted row's family.
  UPDATE agent_session
  SET root_session_id = promotion.root_id,
      family_last_activity_at = promotion.activity_at
  FROM (
    WITH RECURSIVE detached(id, root_id, last_activity_at) AS (
      SELECT id, id, last_activity_at FROM agent_session
      WHERE root_session_id = OLD.root_session_id
        AND forked_from_session_id IS NULL AND id != OLD.root_session_id
      UNION
      SELECT child.id, detached.root_id, child.last_activity_at
      FROM detached JOIN agent_session AS child ON child.forked_from_session_id = detached.id
    ),
    activity AS (
      SELECT root_id, max(last_activity_at) AS latest FROM detached GROUP BY root_id
    )
    SELECT detached.id AS member_id, detached.root_id,
      CASE WHEN detached.id = detached.root_id THEN activity.latest ELSE 0 END AS activity_at
    FROM detached JOIN activity ON activity.root_id = detached.root_id
  ) AS promotion
  WHERE id = promotion.member_id;

  UPDATE agent_session
  SET family_last_activity_at = coalesce((
    SELECT max(member.last_activity_at) FROM agent_session AS member
    WHERE member.root_session_id = agent_session.id
  ), 0)
  WHERE id = OLD.root_session_id;
END;
