CREATE TABLE `sync_state` (
	`id` integer PRIMARY KEY NOT NULL,
	`last_synced_at` integer NOT NULL,
	`last_sync_source` text NOT NULL
);
