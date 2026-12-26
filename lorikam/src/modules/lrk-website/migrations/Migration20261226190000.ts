
import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class Migration20261226190000 extends Migration {
  override async up() {
    this.addSql(`create table "lrk_website_checkout" (
      "id" text primary key,
      "payment_reference" text not null unique,
      "order_id" text unique,
      "stage" text not null,
      "envelope" jsonb,
      "processor" jsonb,
      "guest_nonce" text,
      "guest_expires_at" timestamptz,
      "attempts" integer not null default 0,
      "next_attempt_at" timestamptz not null default now(),
      "lease" text,
      "lease_until" timestamptz,
      "incident" text,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz
    );`)
    this.addSql(`create index "IDX_lrk_website_due" on "lrk_website_checkout" ("next_attempt_at")
      where "stage" not in ('incident', 'rejected') and "deleted_at" is null;`)
  }

  override async down() {
    this.addSql('drop table "lrk_website_checkout";')
  }
}
