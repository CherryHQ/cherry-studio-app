DROP INDEX `agent_session_root_agent_family_activity_idx`;--> statement-breakpoint
DROP INDEX `agent_session_root_family_activity_idx`;--> statement-breakpoint
DROP INDEX `agent_session_root_session_activity_idx`;--> statement-breakpoint
ALTER TABLE `agent_session` ADD `deleted_at` integer;--> statement-breakpoint
ALTER TABLE `agent_session` ADD `trashed_with` text;--> statement-breakpoint
CREATE INDEX `agent_session_deleted_at_idx` ON `agent_session` (`deleted_at`);--> statement-breakpoint
CREATE INDEX `agent_session_trashed_with_idx` ON `agent_session` (`trashed_with`);--> statement-breakpoint
CREATE INDEX `agent_session_root_agent_family_activity_idx` ON `agent_session` (`agent_id`,`family_last_activity_at`,`id`) WHERE "agent_session"."forked_from_session_id" IS NULL AND "agent_session"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `agent_session_root_family_activity_idx` ON `agent_session` (`family_last_activity_at`,`id`) WHERE "agent_session"."forked_from_session_id" IS NULL AND "agent_session"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `agent_session_root_session_activity_idx` ON `agent_session` (`root_session_id`,`last_activity_at`) WHERE "agent_session"."deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE `agent` ADD `purged_at` integer;--> statement-breakpoint
CREATE INDEX `agent_deleted_at_idx` ON `agent` (`deleted_at`);--> statement-breakpoint
UPDATE `agent` SET `purged_at` = `deleted_at` WHERE `deleted_at` IS NOT NULL;--> statement-breakpoint
DROP TRIGGER IF EXISTS agent_session_family_ai;--> statement-breakpoint
DROP TRIGGER IF EXISTS agent_session_family_au_activity;--> statement-breakpoint
DROP TRIGGER IF EXISTS agent_session_family_au_fork;--> statement-breakpoint
DROP TRIGGER IF EXISTS agent_session_family_ad;--> statement-breakpoint
CREATE TRIGGER agent_session_family_ai
AFTER INSERT ON agent_session
BEGIN
  UPDATE agent_session
  SET root_session_id = family.root_id,
      family_last_activity_at = CASE WHEN NEW.deleted_at IS NULL AND family.root_id = NEW.id THEN NEW.last_activity_at ELSE 0 END
  FROM (
    SELECT CASE
      WHEN NEW.deleted_at IS NOT NULL THEN NEW.id
      ELSE coalesce(
        (SELECT root_session_id FROM agent_session WHERE id = NEW.forked_from_session_id AND deleted_at IS NULL),
        NEW.id
      )
    END AS root_id
  ) AS family
  WHERE id = NEW.id;

  UPDATE agent_session
  SET family_last_activity_at = NEW.last_activity_at
  WHERE NEW.deleted_at IS NULL
    AND id = (SELECT root_session_id FROM agent_session WHERE id = NEW.id)
    AND id != NEW.id AND deleted_at IS NULL AND NEW.last_activity_at > family_last_activity_at;

  -- A backup can insert descendants before their parent.
  UPDATE agent_session
  SET root_session_id = (SELECT root_session_id FROM agent_session WHERE id = NEW.id),
      family_last_activity_at = 0
  WHERE id IN (
    WITH RECURSIVE subtree(id) AS (
      SELECT NEW.id WHERE NEW.deleted_at IS NULL AND EXISTS (
        SELECT 1 FROM agent_session WHERE forked_from_session_id = NEW.id AND id != NEW.id AND deleted_at IS NULL
      )
      UNION
      SELECT child.id FROM subtree
      JOIN agent_session AS child ON child.forked_from_session_id = subtree.id AND child.deleted_at IS NULL
    )
    SELECT id FROM subtree WHERE id != NEW.id
  );

  UPDATE agent_session
  SET family_last_activity_at = coalesce((
    SELECT max(member.last_activity_at) FROM agent_session AS member
    WHERE member.root_session_id = agent_session.id AND member.deleted_at IS NULL
  ), 0)
  WHERE NEW.deleted_at IS NULL
    AND id = (SELECT root_session_id FROM agent_session WHERE id = NEW.id)
    AND deleted_at IS NULL
    AND EXISTS (
      SELECT 1 FROM agent_session WHERE forked_from_session_id = NEW.id AND id != NEW.id AND deleted_at IS NULL
    );
END;--> statement-breakpoint
CREATE TRIGGER agent_session_family_au_activity
AFTER UPDATE OF last_activity_at ON agent_session
WHEN NEW.deleted_at IS NULL AND NEW.last_activity_at != OLD.last_activity_at
BEGIN
  UPDATE agent_session
  SET family_last_activity_at = NEW.last_activity_at
  WHERE id = coalesce(NEW.root_session_id, NEW.id)
    AND deleted_at IS NULL
    AND NEW.last_activity_at > family_last_activity_at;

  UPDATE agent_session
  SET family_last_activity_at = coalesce((
    SELECT max(member.last_activity_at) FROM agent_session AS member
    WHERE member.root_session_id = agent_session.id AND member.deleted_at IS NULL
  ), 0)
  WHERE id = coalesce(NEW.root_session_id, NEW.id)
    AND deleted_at IS NULL
    AND NEW.last_activity_at < OLD.last_activity_at AND OLD.last_activity_at >= family_last_activity_at;
END;--> statement-breakpoint
CREATE TRIGGER agent_session_family_au_fork
AFTER UPDATE OF forked_from_session_id ON agent_session
WHEN OLD.forked_from_session_id IS NOT NULL AND NEW.forked_from_session_id IS NULL AND NEW.deleted_at IS NULL
BEGIN
  UPDATE agent_session
  SET root_session_id = NEW.id,
      family_last_activity_at = 0
  WHERE id IN (
    WITH RECURSIVE subtree(id) AS (
      SELECT NEW.id
      UNION ALL
      SELECT child.id FROM subtree
      JOIN agent_session AS child ON child.forked_from_session_id = subtree.id AND child.deleted_at IS NULL
    )
    SELECT id FROM subtree
  );

  UPDATE agent_session
  SET family_last_activity_at = coalesce((
    SELECT max(member.last_activity_at) FROM agent_session AS member
    WHERE member.root_session_id = agent_session.id AND member.deleted_at IS NULL
  ), 0)
  WHERE id IN (NEW.id, OLD.root_session_id) AND deleted_at IS NULL;
END;--> statement-breakpoint
CREATE TRIGGER agent_session_family_au_trash
AFTER UPDATE OF deleted_at ON agent_session
WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL
BEGIN
  UPDATE agent_session
  SET root_session_id = NEW.id,
      family_last_activity_at = 0
  WHERE id = NEW.id;

  UPDATE agent_session
  SET family_last_activity_at = coalesce((
    SELECT max(member.last_activity_at) FROM agent_session AS member
    WHERE member.root_session_id = agent_session.id AND member.deleted_at IS NULL
  ), 0)
  WHERE id = OLD.root_session_id
    AND id != NEW.id
    AND deleted_at IS NULL
    AND OLD.last_activity_at >= family_last_activity_at;
END;--> statement-breakpoint
CREATE TRIGGER agent_session_family_au_restore
AFTER UPDATE OF deleted_at ON agent_session
WHEN OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL
BEGIN
  UPDATE agent_session
  SET root_session_id = family.root_id,
      family_last_activity_at = CASE WHEN family.root_id = NEW.id THEN NEW.last_activity_at ELSE 0 END
  FROM (
    SELECT coalesce(
      (SELECT root_session_id FROM agent_session WHERE id = NEW.forked_from_session_id AND deleted_at IS NULL),
      NEW.id
    ) AS root_id
  ) AS family
  WHERE id = NEW.id;

  UPDATE agent_session
  SET family_last_activity_at = NEW.last_activity_at
  WHERE id = (SELECT root_session_id FROM agent_session WHERE id = NEW.id)
    AND id != NEW.id
    AND deleted_at IS NULL
    AND NEW.last_activity_at > family_last_activity_at;

  UPDATE agent_session
  SET root_session_id = (SELECT root_session_id FROM agent_session WHERE id = NEW.id),
      family_last_activity_at = 0
  WHERE id IN (
    WITH RECURSIVE subtree(id) AS (
      SELECT NEW.id WHERE EXISTS (
        SELECT 1 FROM agent_session WHERE forked_from_session_id = NEW.id AND id != NEW.id AND deleted_at IS NULL
      )
      UNION
      SELECT child.id FROM subtree
      JOIN agent_session AS child ON child.forked_from_session_id = subtree.id AND child.deleted_at IS NULL
    )
    SELECT id FROM subtree WHERE id != NEW.id
  );

  UPDATE agent_session
  SET family_last_activity_at = coalesce((
    SELECT max(member.last_activity_at) FROM agent_session AS member
    WHERE member.root_session_id = agent_session.id AND member.deleted_at IS NULL
  ), 0)
  WHERE id = (SELECT root_session_id FROM agent_session WHERE id = NEW.id)
    AND deleted_at IS NULL
    AND EXISTS (
      SELECT 1 FROM agent_session WHERE forked_from_session_id = NEW.id AND id != NEW.id AND deleted_at IS NULL
    );
END;--> statement-breakpoint
CREATE TRIGGER agent_session_family_ad
AFTER DELETE ON agent_session
WHEN OLD.deleted_at IS NULL
BEGIN
  UPDATE agent_session
  SET family_last_activity_at = coalesce((
    SELECT max(member.last_activity_at) FROM agent_session AS member
    WHERE member.root_session_id = agent_session.id AND member.deleted_at IS NULL
  ), 0)
  WHERE id = OLD.root_session_id AND deleted_at IS NULL AND OLD.last_activity_at >= family_last_activity_at;
END;
