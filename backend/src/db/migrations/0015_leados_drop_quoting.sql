UPDATE "memberships" SET role='viewer' WHERE role IN ('finance','ops');--> statement-breakpoint
UPDATE "invitations" SET role='viewer' WHERE role IN ('finance','ops');--> statement-breakpoint
ALTER TABLE "adjustments" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "approval_policies" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "approval_policy_steps" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "billing_jobs" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "customer_contacts" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "customers" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "customer_tiers" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "discount_category_limits" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "discount_policies" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "discount_tier_limits" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "fulfillment_allocations" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "fulfillment_plans" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "portal_magic_links" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "portal_sessions" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "product_categories" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "products" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "product_variants" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "price_lists" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "price_list_items" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "warehouses" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inventory_balances" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inventory_movements" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "subscription_plans" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "upsell_rules" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "quotes" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "quote_lines" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "quote_versions" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "quote_approvals" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "quote_shares" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "quote_comments" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "negotiation_requests" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "orders" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_lines" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inventory_reservations" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "shipment_lines" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "shipments" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "subscriptions" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "subscription_changes" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "invoices" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "invoice_lines" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "payments" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "provider_events" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "adjustments" CASCADE;--> statement-breakpoint
DROP TABLE "approval_policies" CASCADE;--> statement-breakpoint
DROP TABLE "approval_policy_steps" CASCADE;--> statement-breakpoint
DROP TABLE "billing_jobs" CASCADE;--> statement-breakpoint
DROP TABLE "customer_contacts" CASCADE;--> statement-breakpoint
DROP TABLE "customers" CASCADE;--> statement-breakpoint
DROP TABLE "customer_tiers" CASCADE;--> statement-breakpoint
DROP TABLE "discount_category_limits" CASCADE;--> statement-breakpoint
DROP TABLE "discount_policies" CASCADE;--> statement-breakpoint
DROP TABLE "discount_tier_limits" CASCADE;--> statement-breakpoint
DROP TABLE "fulfillment_allocations" CASCADE;--> statement-breakpoint
DROP TABLE "fulfillment_plans" CASCADE;--> statement-breakpoint
DROP TABLE "portal_magic_links" CASCADE;--> statement-breakpoint
DROP TABLE "portal_sessions" CASCADE;--> statement-breakpoint
DROP TABLE "product_categories" CASCADE;--> statement-breakpoint
DROP TABLE "products" CASCADE;--> statement-breakpoint
DROP TABLE "product_variants" CASCADE;--> statement-breakpoint
DROP TABLE "price_lists" CASCADE;--> statement-breakpoint
DROP TABLE "price_list_items" CASCADE;--> statement-breakpoint
DROP TABLE "warehouses" CASCADE;--> statement-breakpoint
DROP TABLE "inventory_balances" CASCADE;--> statement-breakpoint
DROP TABLE "inventory_movements" CASCADE;--> statement-breakpoint
DROP TABLE "subscription_plans" CASCADE;--> statement-breakpoint
DROP TABLE "upsell_rules" CASCADE;--> statement-breakpoint
DROP TABLE "quotes" CASCADE;--> statement-breakpoint
DROP TABLE "quote_lines" CASCADE;--> statement-breakpoint
DROP TABLE "quote_versions" CASCADE;--> statement-breakpoint
DROP TABLE "quote_approvals" CASCADE;--> statement-breakpoint
DROP TABLE "quote_shares" CASCADE;--> statement-breakpoint
DROP TABLE "quote_comments" CASCADE;--> statement-breakpoint
DROP TABLE "negotiation_requests" CASCADE;--> statement-breakpoint
DROP TABLE "orders" CASCADE;--> statement-breakpoint
DROP TABLE "order_lines" CASCADE;--> statement-breakpoint
DROP TABLE "inventory_reservations" CASCADE;--> statement-breakpoint
DROP TABLE "shipment_lines" CASCADE;--> statement-breakpoint
DROP TABLE "shipments" CASCADE;--> statement-breakpoint
DROP TABLE "subscriptions" CASCADE;--> statement-breakpoint
DROP TABLE "subscription_changes" CASCADE;--> statement-breakpoint
DROP TABLE "invoices" CASCADE;--> statement-breakpoint
DROP TABLE "invoice_lines" CASCADE;--> statement-breakpoint
DROP TABLE "payments" CASCADE;--> statement-breakpoint
DROP TABLE "provider_events" CASCADE;--> statement-breakpoint
ALTER TABLE "memberships" DROP CONSTRAINT "memberships_role_check";--> statement-breakpoint
ALTER TABLE "invitations" DROP CONSTRAINT "invitations_role_check";--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_role_check" CHECK ("memberships"."role" IN ('admin','manager','rep','viewer'));--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_role_check" CHECK ("invitations"."role" IN ('admin','manager','rep','viewer'));
--> statement-breakpoint
DROP TABLE IF EXISTS "alerts" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "notifications" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "report_exports" CASCADE;
