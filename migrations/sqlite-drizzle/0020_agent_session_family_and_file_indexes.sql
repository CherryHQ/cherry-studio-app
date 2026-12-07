ALTER TABLE `agent_session` ADD `root_session_id` text;--> statement-breakpoint
ALTER TABLE `agent_session` ADD `family_last_activity_at` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
WITH RECURSIVE rooted(id, root_id) AS (
  SELECT id, id FROM agent_session WHERE forked_from_session_id IS NULL
  UNION
  SELECT child.id, rooted.root_id
  FROM rooted JOIN agent_session AS child ON child.forked_from_session_id = rooted.id
)
UPDATE agent_session
SET root_session_id = coalesce((SELECT root_id FROM rooted WHERE rooted.id = agent_session.id), id);
--> statement-breakpoint
CREATE INDEX `agent_session_root_session_activity_idx` ON `agent_session` (`root_session_id`,`last_activity_at`);--> statement-breakpoint
UPDATE agent_session
SET family_last_activity_at = (
  SELECT max(member.last_activity_at) FROM agent_session AS member
  WHERE member.root_session_id = agent_session.id
)
WHERE forked_from_session_id IS NULL;
--> statement-breakpoint
CREATE INDEX `agent_session_root_agent_family_activity_idx` ON `agent_session` (`agent_id`,`family_last_activity_at`,`id`) WHERE "agent_session"."forked_from_session_id" IS NULL;--> statement-breakpoint
CREATE INDEX `agent_session_root_family_activity_idx` ON `agent_session` (`family_last_activity_at`,`id`) WHERE "agent_session"."forked_from_session_id" IS NULL;--> statement-breakpoint
CREATE INDEX `fe_library_file_deleted_at_idx` ON `file_entry` (`library_file_id`,`deleted_at`);--> statement-breakpoint
DROP INDEX `fe_library_file_idx`;--> statement-breakpoint
CREATE INDEX `library_file_deleted_folder_updated_id_idx` ON `library_file` (`deleted_at`,`folder_id`,`updated_at`,`id`);--> statement-breakpoint
CREATE TRIGGER agent_session_family_ai
AFTER INSERT ON agent_session
BEGIN
  UPDATE agent_session
  SET root_session_id = family.root_id,
      family_last_activity_at = CASE WHEN family.root_id = NEW.id THEN NEW.last_activity_at ELSE 0 END
  FROM (
    SELECT coalesce(
      (SELECT root_session_id FROM agent_session WHERE id = NEW.forked_from_session_id),
      NEW.id
    ) AS root_id
  ) AS family
  WHERE id = NEW.id;

  UPDATE agent_session
  SET family_last_activity_at = NEW.last_activity_at
  WHERE id = (SELECT root_session_id FROM agent_session WHERE id = NEW.id)
    AND id != NEW.id AND NEW.last_activity_at > family_last_activity_at;

  -- A backup can insert descendants before their parent.
  UPDATE agent_session
  SET root_session_id = (SELECT root_session_id FROM agent_session WHERE id = NEW.id),
      family_last_activity_at = 0
  WHERE id IN (
    WITH RECURSIVE subtree(id) AS (
      SELECT NEW.id WHERE EXISTS (
        SELECT 1 FROM agent_session WHERE forked_from_session_id = NEW.id AND id != NEW.id
      )
      UNION
      SELECT child.id FROM subtree
      JOIN agent_session AS child ON child.forked_from_session_id = subtree.id
    )
    SELECT id FROM subtree WHERE id != NEW.id
  );

  UPDATE agent_session
  SET family_last_activity_at = (
    SELECT max(member.last_activity_at) FROM agent_session AS member
    WHERE member.root_session_id = agent_session.id
  )
  WHERE id = (SELECT root_session_id FROM agent_session WHERE id = NEW.id)
    AND EXISTS (
      SELECT 1 FROM agent_session WHERE forked_from_session_id = NEW.id AND id != NEW.id
    );
END;
--> statement-breakpoint
CREATE TRIGGER agent_session_family_au_activity
AFTER UPDATE OF last_activity_at ON agent_session
WHEN NEW.last_activity_at != OLD.last_activity_at
BEGIN
  UPDATE agent_session
  SET family_last_activity_at = NEW.last_activity_at
  WHERE id = coalesce(NEW.root_session_id, NEW.id)
    AND NEW.last_activity_at > family_last_activity_at;

  UPDATE agent_session
  SET family_last_activity_at = coalesce((
    SELECT max(member.last_activity_at) FROM agent_session AS member
    WHERE member.root_session_id = agent_session.id
  ), 0)
  WHERE id = coalesce(NEW.root_session_id, NEW.id)
    AND NEW.last_activity_at < OLD.last_activity_at AND OLD.last_activity_at >= family_last_activity_at;
END;
--> statement-breakpoint
CREATE TRIGGER agent_session_family_au_fork
AFTER UPDATE OF forked_from_session_id ON agent_session
WHEN OLD.forked_from_session_id IS NOT NULL AND NEW.forked_from_session_id IS NULL
BEGIN
  UPDATE agent_session
  SET root_session_id = NEW.id,
      family_last_activity_at = 0
  WHERE id IN (
    WITH RECURSIVE subtree(id) AS (
      SELECT NEW.id
      UNION ALL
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
  WHERE id IN (NEW.id, OLD.root_session_id);
END;
--> statement-breakpoint
CREATE TRIGGER agent_session_family_ad
AFTER DELETE ON agent_session
BEGIN
  UPDATE agent_session
  SET family_last_activity_at = coalesce((
    SELECT max(member.last_activity_at) FROM agent_session AS member
    WHERE member.root_session_id = agent_session.id
  ), 0)
  WHERE id = OLD.root_session_id AND OLD.last_activity_at >= family_last_activity_at;
END;
