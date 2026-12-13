CREATE TABLE `secret_dismissals` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`group_id` text NOT NULL,
	`fingerprint` text NOT NULL,
	`kind` text NOT NULL,
	`reason` text NOT NULL,
	`note` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`revoked_at` text,
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "secret_dismissals_reason_check" CHECK("secret_dismissals"."reason" IN ('dummy', 'test', 'false_positive', 'other')),
	CONSTRAINT "secret_dismissals_note_length_check" CHECK(length("secret_dismissals"."note") <= 200)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `secret_dismissals_live_idx` ON `secret_dismissals` (`group_id`,`fingerprint`) WHERE "secret_dismissals"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX `secret_dismissals_group_idx` ON `secret_dismissals` (`group_id`,`revoked_at`);--> statement-breakpoint
CREATE INDEX `secret_findings_group_fp_idx` ON `secret_findings` (`group_id`,`fingerprint`);