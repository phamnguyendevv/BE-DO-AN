import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm'

@Entity('warehouses')
export class Warehouse {
  @PrimaryGeneratedColumn({
    type: 'bigint',
    primaryKeyConstraintName: 'PK_warehouses_id',
  })
  public readonly id!: number

  @Column({ type: 'varchar', length: 50, unique: true })
  public code!: string

  @Column({ type: 'varchar', length: 255 })
  public name!: string

  @Column({ type: 'varchar', length: 500, nullable: true })
  public address?: string

  @Column({ type: 'boolean', name: 'is_default', default: false })
  public isDefault!: boolean

  @Column({ type: 'boolean', name: 'is_active', default: true })
  public isActive!: boolean

  @CreateDateColumn({ name: 'created_at' })
  public readonly createdAt!: Date

  @UpdateDateColumn({ name: 'updated_at' })
  public readonly updatedAt!: Date
}
