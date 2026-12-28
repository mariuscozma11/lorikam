import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class Migration20261226200000 extends Migration {
  override async up() {
    this.addSql(`create table "lrk_website_stage_cursor" (
      "id" text primary key,
      "origin" text not null,
      "cutoff" timestamptz not null,
      "sequence" bigint not null default 0
    );`)
    this.addSql(`create table "lrk_website_stage_mail" (
      "event_id" text primary key,
      "sequence" bigint not null unique,
      "order_id" text not null,
      "stage" text not null,
      "handoff" text not null,
      "occurred_at" timestamptz not null,
      "due_date" text,
      "state" text not null default 'pending' check ("state" in ('pending', 'sent', 'skipped', 'incident')),
      "received_at" timestamptz not null default now(),
      "next_attempt_at" timestamptz not null default now(),
      "attempts" integer not null default 0,
      "first_send_at" timestamptz,
      "request_hash" text,
      "lease" text,
      "lease_until" timestamptz,
      "provider_id" text,
      "reason" text,
      unique ("order_id", "stage")
    );`)
    this.addSql(`create index "IDX_lrk_stage_due" on "lrk_website_stage_mail" ("next_attempt_at", "sequence")
      where "state" = 'pending';`)
    this.addSql(`create index "IDX_lrk_stage_pending_order" on "lrk_website_stage_mail" ("order_id", "sequence")
      where "state" = 'pending';`)
  }

  override async down() {
    this.addSql('drop table "lrk_website_stage_mail";')
    this.addSql('drop table "lrk_website_stage_cursor";')
  }
}
