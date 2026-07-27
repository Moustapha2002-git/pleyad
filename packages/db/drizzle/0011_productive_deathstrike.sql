CREATE TABLE `categories` (
	`id` int AUTO_INCREMENT NOT NULL,
	`public_id` varchar(24) NOT NULL,
	`name` varchar(120) NOT NULL,
	`slug` varchar(120) NOT NULL,
	`sort_order` int NOT NULL DEFAULT 0,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `categories_id` PRIMARY KEY(`id`),
	CONSTRAINT `categories_public_id_unique` UNIQUE(`public_id`),
	CONSTRAINT `categories_slug_unique` UNIQUE(`slug`)
);
--> statement-breakpoint
CREATE TABLE `enrollments` (
	`id` int AUTO_INCREMENT NOT NULL,
	`user_id` int NOT NULL,
	`collection_id` int NOT NULL,
	`enrolled_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `enrollments_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_enrollment` UNIQUE(`user_id`,`collection_id`)
);
--> statement-breakpoint
ALTER TABLE `collections` ADD `published` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `collections` ADD `category_id` int;--> statement-breakpoint
ALTER TABLE `collections` ADD `level` enum('beginner','intermediate','advanced');--> statement-breakpoint
ALTER TABLE `collections` ADD `estimated_minutes` int;--> statement-breakpoint
ALTER TABLE `enrollments` ADD CONSTRAINT `enrollments_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `enrollments` ADD CONSTRAINT `enrollments_collection_id_collections_id_fk` FOREIGN KEY (`collection_id`) REFERENCES `collections`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_enrollment_user` ON `enrollments` (`user_id`);--> statement-breakpoint
ALTER TABLE `collections` ADD CONSTRAINT `collections_category_id_categories_id_fk` FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON DELETE no action ON UPDATE no action;