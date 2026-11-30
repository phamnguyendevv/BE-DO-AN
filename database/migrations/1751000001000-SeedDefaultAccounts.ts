import * as bcrypt from 'bcryptjs'
import { MigrationInterface, QueryRunner } from 'typeorm'

const DEFAULT_ACCOUNTS = [
  {
    username: 'admin',
    email: 'admin@example.com',
    password: 'admin123',
    role: 1, // UserRoleEnum.Admin
  },
  {
    username: 'user',
    email: 'user@gmail.com',
    password: 'password123',
    role: 2, // UserRoleEnum.Staff
  },
] as const

export class SeedDefaultAccounts1751000001000 implements MigrationInterface {
  name = 'SeedDefaultAccounts1751000001000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('users'))) return

    for (const account of DEFAULT_ACCOUNTS) {
      const hashedPassword = await bcrypt.hash(account.password, 10)
      await queryRunner.query(
        `
          INSERT INTO "users" (
            "username",
            "email",
            "password",
            "role",
            "status",
            "email_verified",
            "created_at",
            "updated_at"
          )
          VALUES ($1, $2, $3, $4, 1, true, now(), now())
          ON CONFLICT ("email") DO NOTHING
        `,
        [account.username, account.email, hashedPassword, account.role],
      )
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('users'))) return

    await queryRunner.query(`DELETE FROM "users" WHERE "email" = ANY($1)`, [
      DEFAULT_ACCOUNTS.map((account) => account.email),
    ])
  }
}
