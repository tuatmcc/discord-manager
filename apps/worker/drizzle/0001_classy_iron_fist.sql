CREATE TABLE `grade_roles` (
	`grade` integer PRIMARY KEY NOT NULL,
	`role_id` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `grade_roles_role_id_unique` ON `grade_roles` (`role_id`);--> statement-breakpoint
CREATE TABLE `guild_config` (
	`id` integer PRIMARY KEY NOT NULL,
	`fiscal_start_month` integer NOT NULL,
	`approval_channel_id` text
);
--> statement-breakpoint
INSERT OR IGNORE INTO `grade_roles` (`grade`, `role_id`)
	SELECT CAST(substr(`key`, 12) AS INTEGER), `value` FROM `guild_settings`
	WHERE `key` LIKE 'grade.role.%' AND CAST(substr(`key`, 12) AS INTEGER) > 0;
--> statement-breakpoint
INSERT OR IGNORE INTO `guild_config` (`id`, `fiscal_start_month`, `approval_channel_id`)
	SELECT 1,
		COALESCE(
			(SELECT CAST(`value` AS INTEGER) FROM `guild_settings`
				WHERE `key` = 'fiscal.start_month' AND CAST(`value` AS INTEGER) BETWEEN 1 AND 12),
			4
		),
		COALESCE(
			(SELECT `value` FROM `guild_settings`
				WHERE `key` = 'pending.approval_channel'
					AND length(`value`) BETWEEN 17 AND 20 AND `value` NOT GLOB '*[^0-9]*'),
			(SELECT `value` FROM `guild_settings`
				WHERE `key` = 'apply.approval_channel'
					AND length(`value`) BETWEEN 17 AND 20 AND `value` NOT GLOB '*[^0-9]*')
		);
--> statement-breakpoint
DROP TABLE `guild_settings`;