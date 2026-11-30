import { MigrationInterface, QueryRunner } from 'typeorm'

export class InitialSchema1751000000000 implements MigrationInterface {
  name = 'InitialSchema1751000000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "users" (
        "id" BIGSERIAL NOT NULL,
        "username" varchar(255) NOT NULL,
        "email" varchar(255) NOT NULL,
        "password" text NOT NULL,
        "phone" varchar(255),
        "avatarUrl" varchar(255),
        "avatar_public_id" text,
        "address_province" varchar(255),
        "address_district" varchar(255),
        "address_ward" varchar(255),
        "address_detail" varchar(255),
        "role" smallint NOT NULL DEFAULT 2,
        "status" smallint NOT NULL DEFAULT 1,
        "email_verified" boolean NOT NULL DEFAULT true,
        "last_login" TIMESTAMP,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_users_id" PRIMARY KEY ("id")
      )
    `)
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_users_email" ON "users" ("email")`,
    )

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "categories" (
        "id" BIGSERIAL NOT NULL,
        "name" varchar(255) NOT NULL,
        "description" text,
        "is_deleted" boolean NOT NULL DEFAULT false,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_categories_id" PRIMARY KEY ("id")
      )
    `)

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "suppliers" (
        "id" BIGSERIAL NOT NULL,
        "name" varchar(255) NOT NULL,
        "contactName" varchar(255),
        "phone" varchar(50),
        "email" varchar(255),
        "address" varchar(500),
        "note" text,
        "is_deleted" boolean NOT NULL DEFAULT false,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_suppliers_id" PRIMARY KEY ("id")
      )
    `)

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "customers" (
        "id" BIGSERIAL NOT NULL,
        "name" varchar(255) NOT NULL,
        "phone" varchar(50) NOT NULL,
        "email" varchar(255),
        "address" text,
        "note" text,
        "total_orders" integer NOT NULL DEFAULT 0,
        "total_spent" numeric(14,2) NOT NULL DEFAULT 0,
        "last_order_at" TIMESTAMP,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_customers_id" PRIMARY KEY ("id")
      )
    `)
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_customers_phone" ON "customers" ("phone")`,
    )

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "books" (
        "id" BIGSERIAL NOT NULL,
        "isbn" varchar(255),
        "title" varchar(255) NOT NULL,
        "author" varchar(255) NOT NULL,
        "publisher" varchar(255),
        "category" varchar(255) NOT NULL,
        "category_id" bigint,
        "purchasePrice" numeric(12,2) NOT NULL DEFAULT 0,
        "sellingPrice" numeric(12,2) NOT NULL DEFAULT 0,
        "stock" integer NOT NULL DEFAULT 0,
        "minStock" integer NOT NULL DEFAULT 0,
        "status" varchar(50) NOT NULL DEFAULT 'IN_STOCK',
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_books_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_books_category_id" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL
      )
    `)
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_books_status" ON "books" ("status")`,
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_books_category" ON "books" ("category")`,
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_books_category_id" ON "books" ("category_id")`,
    )

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "bookstore_orders" (
        "id" BIGSERIAL NOT NULL,
        "order_code" varchar(50) NOT NULL,
        "customer_name" varchar(255) NOT NULL,
        "customer_phone" varchar(50) NOT NULL,
        "customer_id" bigint,
        "customer_address" text NOT NULL,
        "province_id" integer,
        "district_id" integer,
        "ward_code" varchar(50),
        "items" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "subtotal" numeric(12,2) NOT NULL DEFAULT 0,
        "discount" numeric(12,2) NOT NULL DEFAULT 0,
        "shipping_fee" numeric(12,2) NOT NULL DEFAULT 0,
        "total" numeric(12,2) NOT NULL DEFAULT 0,
        "payment" varchar(50) NOT NULL DEFAULT 'UNPAID',
        "shipping_method" varchar(100) NOT NULL DEFAULT 'Giao Hàng Nhanh (GHN)',
        "tracking_code" varchar(100),
        "status" varchar(50) NOT NULL DEFAULT 'PENDING',
        "note" text,
        "expires_at" timestamptz,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_bookstore_orders_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_bookstore_orders_order_code" UNIQUE ("order_code"),
        CONSTRAINT "FK_bookstore_orders_customer_id" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL
      )
    `)
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_bookstore_orders_order_code" ON "bookstore_orders" ("order_code")`,
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_bookstore_orders_status" ON "bookstore_orders" ("status")`,
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_bookstore_orders_payment" ON "bookstore_orders" ("payment")`,
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_bookstore_orders_status_payment" ON "bookstore_orders" ("status", "payment")`,
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_bookstore_orders_created_at" ON "bookstore_orders" ("created_at")`,
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_bookstore_orders_expires_at" ON "bookstore_orders" ("expires_at")`,
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_bookstore_orders_customer_id" ON "bookstore_orders" ("customer_id")`,
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_bookstore_orders_customer_phone" ON "bookstore_orders" ("customer_phone")`,
    )

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "order_histories" (
        "id" BIGSERIAL NOT NULL,
        "order_id" bigint NOT NULL,
        "order_code" varchar(50) NOT NULL,
        "action" varchar(50) NOT NULL,
        "from_status" varchar(50),
        "to_status" varchar(50),
        "from_payment" varchar(50),
        "to_payment" varchar(50),
        "title" varchar(255) NOT NULL,
        "note" text,
        "actor" varchar(255) NOT NULL DEFAULT 'System',
        "actor_role" varchar(50),
        "metadata" jsonb,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_order_histories_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_order_histories_order_id" FOREIGN KEY ("order_id") REFERENCES "bookstore_orders"("id") ON DELETE CASCADE
      )
    `)
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_order_histories_order_id" ON "order_histories" ("order_id")`,
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_order_histories_order_code" ON "order_histories" ("order_code")`,
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_order_histories_action" ON "order_histories" ("action")`,
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_order_histories_created_at" ON "order_histories" ("created_at")`,
    )

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "import_receipts" (
        "id" BIGSERIAL NOT NULL,
        "receipt_code" varchar(50) NOT NULL,
        "supplier_id" bigint,
        "supplier_name" varchar(255) NOT NULL,
        "import_date" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "total_items" integer NOT NULL DEFAULT 0,
        "total_value" numeric(14,2) NOT NULL DEFAULT 0,
        "note" text,
        "items" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "created_by" varchar(255),
        "created_by_id" bigint,
        "idempotency_key" uuid,
        "request_hash" varchar(64),
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_import_receipts_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_import_receipts_receipt_code" UNIQUE ("receipt_code"),
        CONSTRAINT "FK_import_receipts_supplier_id" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_import_receipts_created_by_id" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL
      )
    `)
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_import_receipts_created_by_id" ON "import_receipts" ("created_by_id")`,
    )
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_import_receipts_idempotency"
      ON "import_receipts" ("created_by_id", "idempotency_key")
      WHERE "idempotency_key" IS NOT NULL
    `)

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "export_receipts" (
        "id" BIGSERIAL NOT NULL,
        "receipt_code" varchar(50) NOT NULL,
        "order_id" bigint,
        "reason" varchar(255) NOT NULL,
        "export_date" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "total_items" integer NOT NULL DEFAULT 0,
        "note" text,
        "items" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "created_by" varchar(255),
        "created_by_id" bigint,
        "idempotency_key" uuid,
        "request_hash" varchar(64),
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_export_receipts_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_export_receipts_receipt_code" UNIQUE ("receipt_code"),
        CONSTRAINT "FK_export_receipts_order_id" FOREIGN KEY ("order_id") REFERENCES "bookstore_orders"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_export_receipts_created_by_id" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL
      )
    `)
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_export_receipts_order_id" ON "export_receipts" ("order_id")`,
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_export_receipts_created_by_id" ON "export_receipts" ("created_by_id")`,
    )
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_export_receipts_idempotency"
      ON "export_receipts" ("created_by_id", "idempotency_key")
      WHERE "idempotency_key" IS NOT NULL
    `)

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "stock_movements" (
        "id" BIGSERIAL NOT NULL,
        "book_id" bigint NOT NULL,
        "book_title" varchar(255) NOT NULL,
        "type" varchar(50) NOT NULL,
        "quantity" integer NOT NULL,
        "before_stock" integer NOT NULL DEFAULT 0,
        "after_stock" integer NOT NULL DEFAULT 0,
        "reference_code" varchar(100),
        "note" text,
        "created_by" varchar(255),
        "created_by_id" bigint,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_stock_movements_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_stock_movements_book_id" FOREIGN KEY ("book_id") REFERENCES "books"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_stock_movements_created_by_id" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL
      )
    `)
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_stock_movements_book_id" ON "stock_movements" ("book_id")`,
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_stock_movements_created_by_id" ON "stock_movements" ("created_by_id")`,
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_stock_movements_created_at" ON "stock_movements" ("created_at")`,
    )

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "stock_audits" (
        "id" BIGSERIAL NOT NULL,
        "audit_code" varchar(50) NOT NULL,
        "title" varchar(255) NOT NULL DEFAULT 'Phiếu kiểm kê kho',
        "audit_date" varchar(50) NOT NULL,
        "status" varchar(20) NOT NULL DEFAULT 'DRAFT',
        "items" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "total_system_stock" integer NOT NULL DEFAULT 0,
        "total_actual_stock" integer NOT NULL DEFAULT 0,
        "total_diff" integer NOT NULL DEFAULT 0,
        "note" text,
        "audited_by" varchar(100) NOT NULL DEFAULT 'Admin',
        "audited_by_id" bigint,
        "balanced_at" TIMESTAMP,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_stock_audits_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_stock_audits_audit_code" UNIQUE ("audit_code"),
        CONSTRAINT "FK_stock_audits_audited_by_id" FOREIGN KEY ("audited_by_id") REFERENCES "users"("id") ON DELETE SET NULL
      )
    `)
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_stock_audits_audited_by_id" ON "stock_audits" ("audited_by_id")`,
    )

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "payment_transactions" (
        "id" BIGSERIAL NOT NULL,
        "reference_code" varchar(255) NOT NULL,
        "gateway" varchar(100),
        "account_number" varchar(100),
        "transfer_amount" numeric(14,2) NOT NULL DEFAULT 0,
        "order_code" varchar(100),
        "order_id" bigint,
        "content" text,
        "status" varchar(50) NOT NULL DEFAULT 'SUCCESS',
        "raw_payload" jsonb,
        "processed_at" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_payment_transactions_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_payment_transactions_reference_code" UNIQUE ("reference_code"),
        CONSTRAINT "FK_payment_transactions_order_id" FOREIGN KEY ("order_id") REFERENCES "bookstore_orders"("id") ON DELETE SET NULL
      )
    `)
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_payment_transactions_reference_code" ON "payment_transactions" ("reference_code")`,
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_payment_transactions_order_id" ON "payment_transactions" ("order_id")`,
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_payment_transactions_created_at" ON "payment_transactions" ("created_at")`,
    )

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "activity_logs" (
        "id" BIGSERIAL NOT NULL,
        "actor_id" bigint,
        "actor_name" varchar(255) NOT NULL,
        "actor_role" varchar(50),
        "action" varchar(50) NOT NULL,
        "resource_type" varchar(100) NOT NULL,
        "resource_id" varchar(100),
        "description" text,
        "metadata" jsonb,
        "ip_address" varchar(64),
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_activity_logs_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_activity_logs_actor_id" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL
      )
    `)
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_activity_logs_created_at" ON "activity_logs" ("created_at")`,
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_activity_logs_actor_id" ON "activity_logs" ("actor_id")`,
    )

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "system_settings" (
        "id" varchar(50) NOT NULL,
        "value" jsonb NOT NULL,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_system_settings_id" PRIMARY KEY ("id")
      )
    `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "system_settings"`)
    await queryRunner.query(`DROP TABLE IF EXISTS "activity_logs"`)
    await queryRunner.query(`DROP TABLE IF EXISTS "payment_transactions"`)
    await queryRunner.query(`DROP TABLE IF EXISTS "stock_audits"`)
    await queryRunner.query(`DROP TABLE IF EXISTS "stock_movements"`)
    await queryRunner.query(`DROP TABLE IF EXISTS "export_receipts"`)
    await queryRunner.query(`DROP TABLE IF EXISTS "import_receipts"`)
    await queryRunner.query(`DROP TABLE IF EXISTS "order_histories"`)
    await queryRunner.query(`DROP TABLE IF EXISTS "bookstore_orders"`)
    await queryRunner.query(`DROP TABLE IF EXISTS "books"`)
    await queryRunner.query(`DROP TABLE IF EXISTS "customers"`)
    await queryRunner.query(`DROP TABLE IF EXISTS "suppliers"`)
    await queryRunner.query(`DROP TABLE IF EXISTS "categories"`)
    await queryRunner.query(`DROP TABLE IF EXISTS "users"`)
  }
}
