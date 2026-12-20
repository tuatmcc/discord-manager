PRAGMA foreign_keys=OFF;--> statement-breakpoint
UPDATE pending_actions SET input_signature = '' WHERE input_signature IS NULL;--> statement-breakpoint
UPDATE pending_actions SET fields_json = '[]' WHERE fields_json IS NULL;--> statement-breakpoint
CREATE TABLE `__new_pending_actions` (
	`id` text PRIMARY KEY NOT NULL,
	`action_id` text NOT NULL,
	`input_json` text NOT NULL,
	`input_signature` text NOT NULL,
	`fields_json` text NOT NULL,
	`summary` text NOT NULL,
	`requested_by` text NOT NULL,
	`requested_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`state` text DEFAULT 'open' NOT NULL,
	`resolved_by` text,
	`resolved_at` integer
);
--> statement-breakpoint
INSERT INTO `__new_pending_actions`("id", "action_id", "input_json", "input_signature", "fields_json", "summary", "requested_by", "requested_at", "expires_at", "state", "resolved_by", "resolved_at") SELECT "id", "action_id", "input_json", "input_signature", "fields_json", "summary", "requested_by", "requested_at", "expires_at", "state", "resolved_by", "resolved_at" FROM `pending_actions`;--> statement-breakpoint
DROP TABLE `pending_actions`;--> statement-breakpoint
ALTER TABLE `__new_pending_actions` RENAME TO `pending_actions`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `idx_pending_state` ON `pending_actions` (`state`);