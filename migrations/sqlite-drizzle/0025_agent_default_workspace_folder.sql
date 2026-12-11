ALTER TABLE `agent` ADD `default_workspace_folder_id` text REFERENCES file_folder(id) ON DELETE SET NULL;
