CREATE INDEX `agent_session_message_resource_idx` ON `agent_session_message` (`session_id`,`id`) WHERE role = 'assistant' AND (
  instr(data, '"fileEntryId"') > 0 OR
  instr(data, '"desktop_dispatch_task"') > 0 OR
  instr(data, char(92) || 'u') > 0
);