import { MigrationInterface, QueryRunner } from 'typeorm'

export class MultiWarehouseInventory1751000002000
  implements MigrationInterface
{
  name = 'MultiWarehouseInventory1751000002000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "warehouses" (
        "id" BIGSERIAL NOT NULL,
        "code" varchar(50) NOT NULL,
        "name" varchar(255) NOT NULL,
        "address" varchar(500),
        "is_default" boolean NOT NULL DEFAULT false,
        "is_active" boolean NOT NULL DEFAULT true,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_warehouses_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_warehouses_code" UNIQUE ("code")
      )
    `)

    await queryRunner.query(`
      INSERT INTO "warehouses" ("code", "name", "address", "is_default", "is_active")
      SELECT v."code", v."name", v."address", v."is_default", true
      FROM (
        VALUES
          ('KHO-01', 'Kho Trung Tâm (Kho 1)', 'Trụ sở chính', true),
          ('KHO-02', 'Kho Chi Nhánh 2', 'Chi nhánh 2', false),
          ('KHO-03', 'Kho Chi Nhánh 3', 'Chi nhánh 3', false)
      ) AS v("code", "name", "address", "is_default")
      WHERE NOT EXISTS (SELECT 1 FROM "warehouses" LIMIT 1)
    `)

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "warehouse_stocks" (
        "id" BIGSERIAL NOT NULL,
        "warehouse_id" bigint NOT NULL,
        "book_id" bigint NOT NULL,
        "stock" integer NOT NULL DEFAULT 0,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_warehouse_stocks_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_warehouse_stocks_warehouse_book" UNIQUE ("warehouse_id", "book_id"),
        CONSTRAINT "FK_warehouse_stocks_warehouse_id" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_warehouse_stocks_book_id" FOREIGN KEY ("book_id") REFERENCES "books"("id") ON DELETE CASCADE
      )
    `)
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_warehouse_stocks_book_id" ON "warehouse_stocks" ("book_id")`,
    )

    // Backfill existing books' stock into default warehouse, and initialize 0 for other active warehouses
    await queryRunner.query(`
      INSERT INTO "warehouse_stocks" ("warehouse_id", "book_id", "stock")
      SELECT w."id", b."id", CASE WHEN w."is_default" THEN GREATEST(0, COALESCE(b."stock", 0)) ELSE 0 END
      FROM "books" b
      CROSS JOIN "warehouses" w
      ON CONFLICT ("warehouse_id", "book_id") DO NOTHING
    `)

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "warehouse_transfers" (
        "id" BIGSERIAL NOT NULL,
        "transfer_code" varchar(50) NOT NULL,
        "from_warehouse_id" bigint NOT NULL,
        "from_warehouse_name" varchar(255) NOT NULL,
        "to_warehouse_id" bigint NOT NULL,
        "to_warehouse_name" varchar(255) NOT NULL,
        "transfer_date" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "total_items" integer NOT NULL DEFAULT 0,
        "note" text,
        "items" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "created_by" varchar(255),
        "created_by_id" bigint,
        "idempotency_key" uuid,
        "request_hash" varchar(64),
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_warehouse_transfers_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_warehouse_transfers_transfer_code" UNIQUE ("transfer_code"),
        CONSTRAINT "FK_warehouse_transfers_from_warehouse_id" FOREIGN KEY ("from_warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_warehouse_transfers_to_warehouse_id" FOREIGN KEY ("to_warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_warehouse_transfers_created_by_id" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL
      )
    `)
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_warehouse_transfers_from_warehouse_id" ON "warehouse_transfers" ("from_warehouse_id")`,
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_warehouse_transfers_to_warehouse_id" ON "warehouse_transfers" ("to_warehouse_id")`,
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_warehouse_transfers_created_by_id" ON "warehouse_transfers" ("created_by_id")`,
    )
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_warehouse_transfers_idempotency"
      ON "warehouse_transfers" ("created_by_id", "idempotency_key")
      WHERE "idempotency_key" IS NOT NULL
    `)

    // Add warehouse columns to receipts, movements, audits, and orders
    const tables = [
      'import_receipts',
      'export_receipts',
      'stock_movements',
      'stock_audits',
      'bookstore_orders',
    ]
    for (const table of tables) {
      await queryRunner.query(
        `ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "warehouse_id" bigint`,
      )
      await queryRunner.query(
        `ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "warehouse_name" varchar(255)`,
      )
      await queryRunner.query(
        `CREATE INDEX IF NOT EXISTS "IDX_${table}_warehouse_id" ON "${table}" ("warehouse_id")`,
      )
      await queryRunner.query(`
        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'FK_${table}_warehouse_id'
          ) THEN
            ALTER TABLE "${table}"
            ADD CONSTRAINT "FK_${table}_warehouse_id"
            FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE SET NULL;
          END IF;
        END $$;
      `)
      await queryRunner.query(`
        UPDATE "${table}" t
        SET "warehouse_id" = w."id",
            "warehouse_name" = COALESCE(t."warehouse_name", w."name")
        FROM (
          SELECT "id", "name" FROM "warehouses" ORDER BY "is_default" DESC, "id" ASC LIMIT 1
        ) w
        WHERE t."warehouse_id" IS NULL
      `)
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const tables = [
      'bookstore_orders',
      'stock_audits',
      'stock_movements',
      'export_receipts',
      'import_receipts',
    ]
    for (const table of tables) {
      await queryRunner.query(
        `ALTER TABLE "${table}" DROP CONSTRAINT IF EXISTS "FK_${table}_warehouse_id"`,
      )
      await queryRunner.query(
        `DROP INDEX IF EXISTS "IDX_${table}_warehouse_id"`,
      )
      await queryRunner.query(
        `ALTER TABLE "${table}" DROP COLUMN IF EXISTS "warehouse_name"`,
      )
      await queryRunner.query(
        `ALTER TABLE "${table}" DROP COLUMN IF EXISTS "warehouse_id"`,
      )
    }
    await queryRunner.query(`DROP TABLE IF EXISTS "warehouse_transfers"`)
    await queryRunner.query(`DROP TABLE IF EXISTS "warehouse_stocks"`)
    await queryRunner.query(`DROP TABLE IF EXISTS "warehouses"`)
  }
}
