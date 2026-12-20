PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_promotion_campaigns` (
	`fiscal_year` integer PRIMARY KEY NOT NULL,
	`started_at` integer NOT NULL,
	`deadline_at` integer NOT NULL,
	`closed_at` integer,
	`unreachable_reported_at` integer,
	`origin` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_promotion_campaigns`("fiscal_year", "started_at", "deadline_at", "closed_at", "unreachable_reported_at", "origin") SELECT "fiscal_year", "started_at", "deadline_at", "closed_at", "unreachable_reported_at", "origin" FROM `promotion_campaigns`;--> statement-breakpoint
DROP TABLE `promotion_campaigns`;--> statement-breakpoint
ALTER TABLE `__new_promotion_campaigns` RENAME TO `promotion_campaigns`;--> statement-breakpoint
PRAGMA foreign_keys=ON;