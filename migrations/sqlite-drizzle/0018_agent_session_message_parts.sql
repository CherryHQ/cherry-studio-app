CREATE TABLE `agent_session_message_part` (
	`id` text PRIMARY KEY NOT NULL,
	`message_id` text NOT NULL,
	`session_id` text NOT NULL,
	`seq` integer NOT NULL,
	`type` text NOT NULL,
	`payload` text NOT NULL,
	`pos` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`message_id`) REFERENCES `agent_session_message`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`session_id`) REFERENCES `agent_session`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `agent_session_tool_output` (
	`message_id` text NOT NULL,
	`tool_call_id` text NOT NULL,
	`part_id` text DEFAULT '' NOT NULL,
	`session_id` text NOT NULL,
	`output` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`message_id`, `tool_call_id`, `part_id`),
	FOREIGN KEY (`message_id`) REFERENCES `agent_session_message`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`session_id`) REFERENCES `agent_session`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
DROP INDEX `agent_session_message_resource_idx`;
--> statement-breakpoint
-- The same protocol part ID can appear in multiple legacy forks. Only the new row ID is unique.
INSERT INTO agent_session_message_part (id, message_id, session_id, seq, type, payload, created_at, updated_at)
SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' ||
    substr(lower(hex(randomblob(2))), 2) || '-' ||
    substr('89ab', (random() & 3) + 1, 1) || substr(lower(hex(randomblob(2))), 2) || '-' ||
    lower(hex(randomblob(6))),
  message.id, message.session_id, part.key,
  CASE WHEN part.type = 'object' THEN coalesce(part.value ->> '$.type', '') ELSE '' END,
  CASE part.type
    WHEN 'object' THEN part.value
    WHEN 'array' THEN part.value
    WHEN 'true' THEN 'true'
    WHEN 'false' THEN 'false'
    ELSE json_quote(part.value)
  END,
  message.created_at, message.updated_at
FROM agent_session_message AS message
CROSS JOIN json_each(
  CASE WHEN json_valid(message.data) THEN
    CASE json_type(message.data, '$.parts')
      WHEN 'array' THEN json_extract(message.data, '$.parts')
      ELSE CASE WHEN json_type(message.data) = 'object' AND json_type(message.data, '$.parts') IS NULL
        THEN '[]' ELSE '[null]' END
    END
  ELSE '[null]' END
) AS part
WHERE EXISTS (SELECT 1 FROM agent_session AS session WHERE session.id = message.session_id);
--> statement-breakpoint
INSERT INTO agent_session_tool_output (message_id, tool_call_id, part_id, session_id, output, created_at, updated_at)
SELECT message_id, coalesce(payload ->> '$.toolCallId', ''), id, session_id,
  payload -> '$.output', created_at, updated_at
FROM agent_session_message_part
WHERE type = 'dynamic-tool'
  AND payload ->> '$.state' IN ('output-available', 'error')
  AND coalesce(payload ->> '$.toolRef.capabilityId', payload ->> '$.toolName', '') NOT IN (
    'load_skill', 'adapt_skill', 'load_workflow', 'desktop_dispatch_task', 'agent_create', 'agent_update',
    'ask_user_question', 'write_file', 'edit_file', 'transcribe_audio', 'web_search', 'web_fetch',
    'builtin_web_search', 'builtin_web_search_preview'
  )
  AND json_type(payload, '$.output.$deferredToolResult') IS NULL
  AND length(CAST((payload -> '$.output') AS BLOB)) > 32768;
--> statement-breakpoint
UPDATE agent_session_message_part AS part
SET payload = json_set(part.payload, '$.output', (
  SELECT json_patch(
    json_object(
      '$deferredToolResult', json_patch(
        json_object('sessionId', result.session_id, 'messageId', result.message_id,
          'toolCallId', result.tool_call_id, 'partId', result.part_id,
          'byteLength', length(CAST(result.output AS BLOB))),
        json_object('excerpt', substr(coalesce(
          CASE WHEN json_type(result.output, '$.value') = 'text' THEN result.output ->> '$.value' END,
          CASE WHEN json_type(result.output, '$.value.output') = 'text' THEN result.output ->> '$.value.output' END,
          CASE WHEN json_type(result.output, '$.value.stdout') = 'text' THEN result.output ->> '$.value.stdout' END,
          CASE WHEN json_type(result.output, '$.value.text') = 'text' THEN result.output ->> '$.value.text' END,
          CASE WHEN json_type(result.output, '$.value.error.message') = 'text' THEN result.output ->> '$.value.error.message' END
        ), 1, 256))
      ),
      'artifacts', json(CASE
        WHEN json_type(result.output, '$.artifacts') = 'array' THEN result.output -> '$.artifacts'
        ELSE '[]'
      END)
    ),
    json_object(
      'mcpSource', json(result.output -> '$.mcpSource'),
      'mcpApp', json(result.output -> '$.mcpApp'),
      'summary', json((
        SELECT json_group_object(key, json(CASE
          WHEN type = 'text' THEN json_quote(substr(value, 1, 256))
          WHEN type = 'true' THEN 'true'
          WHEN type = 'false' THEN 'false'
          ELSE json_quote(value)
        END))
        FROM (
          SELECT 'isError' AS key,
            CASE WHEN json_type(result.output, '$.value') = 'object' AND json_type(result.output, '$.value.isError') IS NOT NULL
              THEN json_type(result.output, '$.value.isError')
              ELSE json_type(result.output, '$.isError') END AS type,
            CASE WHEN json_type(result.output, '$.value') = 'object' AND json_type(result.output, '$.value.isError') IS NOT NULL
              THEN result.output ->> '$.value.isError'
              ELSE result.output ->> '$.isError' END AS value
          UNION ALL SELECT 'status', json_type(result.output, '$.value.status'), result.output ->> '$.value.status'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'state', json_type(result.output, '$.value.state'), result.output ->> '$.value.state'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'error',
            CASE
              WHEN json_type(result.output, '$.value.error.message') = 'text' THEN 'text'
              WHEN json_type(result.output, '$.value.error') = 'text' THEN 'text'
            END,
            CASE
              WHEN json_type(result.output, '$.value.error.message') = 'text' THEN result.output ->> '$.value.error.message'
              WHEN json_type(result.output, '$.value.error') = 'text' THEN result.output ->> '$.value.error'
            END
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'filename', json_type(result.output, '$.value.filename'), result.output ->> '$.value.filename'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'code', json_type(result.output, '$.value.code'), result.output ->> '$.value.code'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'name', json_type(result.output, '$.value.name'), result.output ->> '$.value.name'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'exitCode', json_type(result.output, '$.value.exitCode'), result.output ->> '$.value.exitCode'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'lineCount', json_type(result.output, '$.value.lineCount'), result.output ->> '$.value.lineCount'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'startLine', json_type(result.output, '$.value.startLine'), result.output ->> '$.value.startLine'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'totalLines', json_type(result.output, '$.value.totalLines'), result.output ->> '$.value.totalLines'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'characterCount', json_type(result.output, '$.value.characterCount'), result.output ->> '$.value.characterCount'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'offset', json_type(result.output, '$.value.offset'), result.output ->> '$.value.offset'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'totalCharacters', json_type(result.output, '$.value.totalCharacters'), result.output ->> '$.value.totalCharacters'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'replacements', json_type(result.output, '$.value.replacements'), result.output ->> '$.value.replacements'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'size', json_type(result.output, '$.value.size'), result.output ->> '$.value.size'
            WHERE json_type(result.output, '$.value') = 'object'
        )
        WHERE (key = 'isError' AND type IN ('true', 'false'))
          OR (key IN ('status', 'state', 'error', 'filename', 'code', 'name') AND type = 'text')
          OR (key IN ('exitCode', 'lineCount', 'startLine', 'totalLines', 'characterCount', 'offset',
            'totalCharacters', 'replacements', 'size') AND type IN ('integer', 'real'))
      ))
    )
  )
  FROM agent_session_tool_output AS result
  WHERE result.message_id = part.message_id
    AND result.tool_call_id = coalesce(part.payload ->> '$.toolCallId', '')
    AND result.part_id = part.id
))
WHERE type = 'dynamic-tool' AND EXISTS (
  SELECT 1 FROM agent_session_tool_output AS result
  WHERE result.message_id = part.message_id
    AND result.tool_call_id = coalesce(part.payload ->> '$.toolCallId', '')
    AND result.part_id = part.id
);
--> statement-breakpoint
UPDATE agent_session_message
SET data = CASE WHEN json_valid(data) THEN
  CASE WHEN json_type(data) = 'object' THEN json_remove(data, '$.parts') ELSE '{}' END
  ELSE '{}' END
WHERE (CASE WHEN json_valid(data)
  THEN json_type(data) <> 'object' OR json_type(data, '$.parts') IS NOT NULL
  ELSE 1 END)
  AND EXISTS (SELECT 1 FROM agent_session AS session WHERE session.id = agent_session_message.session_id);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_session_message_part_message_seq_uniq` ON `agent_session_message_part` (`message_id`,`seq`);--> statement-breakpoint
CREATE INDEX `agent_session_message_part_session_idx` ON `agent_session_message_part` (`session_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `agent_session_message_part_pos_uniq` ON `agent_session_message_part` (`session_id`,`pos`);--> statement-breakpoint
CREATE INDEX `agent_session_message_part_session_type_msg_idx` ON `agent_session_message_part` (`session_id`,`type`,`message_id`);--> statement-breakpoint
CREATE INDEX `agent_session_tool_output_session_idx` ON `agent_session_tool_output` (`session_id`);--> statement-breakpoint
CREATE INDEX `agent_session_message_model_id_idx` ON `agent_session_message` (`model_id`);
