CREATE TABLE `pending_approval_messages` (
	`pending_id` text NOT NULL,
	`channel_id` text NOT NULL,
	`message_id` text PRIMARY KEY NOT NULL,
	FOREIGN KEY (`pending_id`) REFERENCES `pending_actions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_pending_approval_messages_pending` ON `pending_approval_messages` (`pending_id`);