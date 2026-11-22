CREATE TABLE `product_bundle_items` (
	`id` int AUTO_INCREMENT NOT NULL,
	`bundle_id` int NOT NULL,
	`product_id` int NOT NULL,
	`quantity` int NOT NULL DEFAULT 1,
	`option_value` varchar(80),
	`sort_order` int NOT NULL DEFAULT 0,
	CONSTRAINT `product_bundle_items_id` PRIMARY KEY(`id`),
	CONSTRAINT `product_bundle_items_uq` UNIQUE(`bundle_id`,`product_id`)
);
--> statement-breakpoint
ALTER TABLE `order_items` ADD `components` json;--> statement-breakpoint
ALTER TABLE `orders` ADD `weight_grams` int;--> statement-breakpoint
ALTER TABLE `products` ADD `weight_grams` int;--> statement-breakpoint
ALTER TABLE `product_bundle_items` ADD CONSTRAINT `product_bundle_items_bundle_id_products_id_fk` FOREIGN KEY (`bundle_id`) REFERENCES `products`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `product_bundle_items` ADD CONSTRAINT `product_bundle_items_product_id_products_id_fk` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `product_bundle_items_product_idx` ON `product_bundle_items` (`product_id`);