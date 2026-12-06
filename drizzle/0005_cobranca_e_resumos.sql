CREATE TYPE "public"."collection_contact_kind" AS ENUM('whatsapp', 'promessa', 'anotacao');--> statement-breakpoint
CREATE TABLE "collection_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"kind" "collection_contact_kind" NOT NULL,
	"stage" text,
	"receivable_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"amount" numeric(12, 2),
	"promised_date" date,
	"note" text,
	"message" text,
	"created_by_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "finance_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"period" text NOT NULL,
	"data" jsonb NOT NULL,
	"triggered_by" text,
	"generated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_reports_period_unique" UNIQUE("period")
);
--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "collection_template_reminder" text;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "collection_template_notice" text;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "collection_template_final" text;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "collection_cooldown_days" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "monthly_report_day" integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "last_overdue_alert_on" date;--> statement-breakpoint
ALTER TABLE "collection_contacts" ADD CONSTRAINT "collection_contacts_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_contacts" ADD CONSTRAINT "collection_contacts_created_by_id_user_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "collection_contacts_customer_idx" ON "collection_contacts" USING btree ("customer_id","created_at");