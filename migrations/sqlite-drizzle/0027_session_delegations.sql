ALTER TABLE `agent_session_message` ADD `delegations` text;--> statement-breakpoint
CREATE INDEX `agent_session_message_delegations_idx` ON `agent_session_message` (`session_id`) WHERE "agent_session_message"."delegations" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `agent_session_message_delegations_pending_idx` ON `agent_session_message` (`session_id`) WHERE json_extract("agent_session_message"."delegations", '$.pending') = 1;--> statement-breakpoint
ALTER TABLE `agent_session` ADD `owner_session_id` text REFERENCES agent_session(id) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE `agent_session` ADD `spawn_message_id` text;--> statement-breakpoint
ALTER TABLE `agent_session` ADD `spawn_tool_call_id` text;--> statement-breakpoint
CREATE INDEX `agent_session_owner_idx` ON `agent_session` (`owner_session_id`) WHERE "agent_session"."owner_session_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `agent_session_spawn_uniq` ON `agent_session` (`spawn_message_id`,`spawn_tool_call_id`) WHERE "agent_session"."spawn_message_id" IS NOT NULL;--> statement-breakpoint
-- A queued call may have no private session yet. Preserve existing transcripts and
-- reserve an empty private session for every call still waiting for admission.
INSERT INTO agent_session (
  id, agent_id, name, is_name_manually_edited, model, workspace_folder_id,
  last_activity_at, created_at, updated_at, owner_session_id, spawn_message_id, spawn_tool_call_id
)
SELECT task.id, parent.agent_id, task.data ->> '$.description', 1, model.id, folder.id,
       task.created_at, task.created_at, task.created_at, task.parent_id, task.origin_id, task.call_id
FROM agent_subagent AS task
JOIN agent_session AS parent ON parent.id = task.parent_id
LEFT JOIN user_model AS model ON model.id = task.data ->> '$.modelId'
LEFT JOIN file_folder AS folder ON folder.id = task.data ->> '$.runs[0].workspaceFolderId'
WHERE task.id <> task.parent_id
ON CONFLICT(id) DO UPDATE SET
  owner_session_id = excluded.owner_session_id,
  spawn_message_id = excluded.spawn_message_id,
  spawn_tool_call_id = excluded.spawn_tool_call_id,
  name = excluded.name,
  is_name_manually_edited = 1;
--> statement-breakpoint
-- Each follow-up belongs to the answer that issued it. Group parallel calls
-- together without changing the order of successive attempts on one child.
WITH requests AS (
  SELECT task.parent_id, run.value ->> '$.originId' AS origin_id,
    run.value ->> '$.endedAt' IS NULL AS pending,
    json_patch(json_remove(run.value, '$.originId', '$.state'), json_object(
      'sessionId', task.id, 'modelId', task.data ->> '$.modelId', 'fork', task.data -> '$.fork',
      'control', CASE
        WHEN run.value ->> '$.state' IN ('stopping', 'stopped') THEN run.value ->> '$.state'
        WHEN run.value ->> '$.state' IN ('failed', 'interrupted')
          AND (answer.status IS NULL OR answer.status IN ('pending', 'streaming')) THEN run.value ->> '$.state'
        WHEN run.value ->> '$.state' = 'running' AND answer.id IS NULL THEN 'interrupted'
      END
    )) AS request
  FROM agent_subagent AS task
  JOIN json_each(task.data, '$.runs') AS run
  LEFT JOIN agent_session_message AS answer
    ON answer.id = run.value ->> '$.answerId' AND answer.session_id = task.id
  ORDER BY task.created_at, task.id, run.key
), owners AS (
  SELECT parent_id, origin_id, json_object(
    'pending', max(pending), 'calls', json_group_array(json(request))
  ) AS payload
  FROM requests GROUP BY parent_id, origin_id
)
UPDATE agent_session_message SET delegations = owners.payload
FROM owners
WHERE agent_session_message.id = owners.origin_id AND agent_session_message.session_id = owners.parent_id;
--> statement-breakpoint
DROP TRIGGER agent_subagent_delete_child;
--> statement-breakpoint
DROP TABLE agent_subagent;
--> statement-breakpoint
CREATE TRIGGER agent_session_delete_spawned AFTER DELETE ON agent_session_message
WHEN OLD.delegations IS NOT NULL
BEGIN
  DELETE FROM agent_session WHERE owner_session_id = OLD.session_id AND spawn_message_id = OLD.id;
END;
