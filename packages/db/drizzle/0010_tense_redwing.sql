ALTER TABLE `notifications` ADD `title_key` varchar(64);--> statement-breakpoint
ALTER TABLE `notifications` ADD `body_key` varchar(64);--> statement-breakpoint
ALTER TABLE `notifications` ADD `params_json` text;