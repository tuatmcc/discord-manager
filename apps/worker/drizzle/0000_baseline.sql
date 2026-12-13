CREATE TABLE `audit_log` (
	`id` text PRIMARY KEY NOT NULL,
	`at` integer NOT NULL,
	`actor_id` text NOT NULL,
	`action` text NOT NULL,
	`target` text,
	`detail_json` text
);
--> statement-breakpoint
CREATE INDEX `idx_audit_at` ON `audit_log` (`at`);--> statement-breakpoint
CREATE TABLE `config` (
	`id` integer PRIMARY KEY NOT NULL,
	`fiscal_start_month` integer NOT NULL,
	`approval_channel_id` text
);
--> statement-breakpoint
CREATE TABLE `grade_roles` (
	`grade` integer PRIMARY KEY NOT NULL,
	`role_id` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `grade_roles_role_id_unique` ON `grade_roles` (`role_id`);--> statement-breakpoint
CREATE TABLE `member_profile_fields` (
	`discord_id` text NOT NULL,
	`field_key` text NOT NULL,
	`value` text,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`discord_id`, `field_key`),
	FOREIGN KEY (`discord_id`) REFERENCES `members`(`discord_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_profile_key` ON `member_profile_fields` (`field_key`);--> statement-breakpoint
CREATE TABLE `member_year_records` (
	`discord_id` text NOT NULL,
	`fiscal_year` integer NOT NULL,
	`grade` integer,
	`status` text NOT NULL,
	`note` text,
	`recorded_at` integer NOT NULL,
	PRIMARY KEY(`discord_id`, `fiscal_year`)
);
--> statement-breakpoint
CREATE INDEX `idx_year_records_year` ON `member_year_records` (`fiscal_year`);--> statement-breakpoint
CREATE TABLE `members` (
	`discord_id` text PRIMARY KEY NOT NULL,
	`display_name` text NOT NULL,
	`username` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`grade` integer,
	`joined_at` integer,
	`approved_at` integer,
	`left_at` integer,
	`consent_at` integer,
	`source` text,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_members_status` ON `members` (`status`);--> statement-breakpoint
CREATE TABLE `pending_actions` (
	`id` text PRIMARY KEY NOT NULL,
	`action_id` text NOT NULL,
	`input_json` text NOT NULL,
	`input_signature` text,
	`fields_json` text,
	`summary` text NOT NULL,
	`requested_by` text NOT NULL,
	`requested_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`state` text DEFAULT 'open' NOT NULL,
	`resolved_by` text,
	`resolved_at` integer
);
--> statement-breakpoint
CREATE INDEX `idx_pending_state` ON `pending_actions` (`state`);--> statement-breakpoint
CREATE TABLE `promotion_campaigns` (
	`fiscal_year` integer PRIMARY KEY NOT NULL,
	`started_at` integer NOT NULL,
	`deadline_at` integer NOT NULL,
	`closed_at` integer,
	`unreachable_reported_at` integer,
	`origin` text
);
--> statement-breakpoint
CREATE TABLE `promotion_targets` (
	`fiscal_year` integer NOT NULL,
	`discord_id` text NOT NULL,
	`grade_from` integer,
	`dm_state` text DEFAULT 'pending' NOT NULL,
	`dm_error` text,
	`reminders` integer DEFAULT 0 NOT NULL,
	`answered_at` integer,
	`choice` text,
	`note` text,
	`grade_to` integer,
	PRIMARY KEY(`fiscal_year`, `discord_id`)
);
--> statement-breakpoint
CREATE INDEX `idx_promotion_targets_open` ON `promotion_targets` (`fiscal_year`,`answered_at`);--> statement-breakpoint
CREATE TABLE `role_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`discord_id` text NOT NULL,
	`role_id` text NOT NULL,
	`op` text NOT NULL,
	`state` text DEFAULT 'queued' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`not_before` integer NOT NULL,
	`last_error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_role_jobs_due` ON `role_jobs` (`state`,`not_before`);--> statement-breakpoint
CREATE INDEX `idx_role_jobs_member` ON `role_jobs` (`discord_id`,`role_id`,`op`,`state`);--> statement-breakpoint
CREATE TABLE `role_resync_jobs` (
	`discord_id` text PRIMARY KEY NOT NULL,
	`state` text DEFAULT 'queued' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`not_before` integer NOT NULL,
	`last_error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_role_resync_due` ON `role_resync_jobs` (`state`,`not_before`);