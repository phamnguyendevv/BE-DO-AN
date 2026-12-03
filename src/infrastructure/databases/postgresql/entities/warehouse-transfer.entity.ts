import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm'

import { WarehouseTransferItem } from '@domain/entities/warehouse-transfer.entity'

import { User } from './user.entity'
import { Warehouse } from './warehouse.entity'

@Entity('warehouse_transfers')
@Index('IDX_warehouse_transfers_from_warehouse_id', ['fromWarehouseId'])
@Index('IDX_warehouse_transfers_to_warehouse_id', ['toWarehouseId'])
@Index('IDX_warehouse_transfers_created_by_id', ['createdById'])
@Index('UQ_warehouse_transfers_idempotency', ['createdById', 'idempotencyKey'], {
  unique: true,
  where: '"idempotency_key" IS NOT NULL',
})
export class WarehouseTransfer {
  @PrimaryGeneratedColumn({
    type: 'bigint',
    primaryKeyConstraintName: 'PK_warehouse_transfers_id',
  })
  public readonly id!: number

  @Column({ type: 'varchar', length: 50, name: 'transfer_code', unique: true })
  public transferCode!: string

  @Column({ type: 'bigint', name: 'from_warehouse_id' })
  public fromWarehouseId!: number

  @ManyToOne(() => Warehouse, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'from_warehouse_id' })
  public fromWarehouse?: Warehouse

  @Column({ type: 'varchar', length: 255, name: 'from_warehouse_name' })
  public fromWarehouseName!: string

  @Column({ type: 'bigint', name: 'to_warehouse_id' })
  public toWarehouseId!: number

  @ManyToOne(() => Warehouse, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'to_warehouse_id' })
  public toWarehouse?: Warehouse

  @Column({ type: 'varchar', length: 255, name: 'to_warehouse_name' })
  public toWarehouseName!: string

  @Column({
    type: 'timestamp',
    name: 'transfer_date',
    default: () => 'CURRENT_TIMESTAMP',
  })
  public transferDate!: Date

  @Column({ type: 'int', name: 'total_items', default: 0 })
  public totalItems!: number

  @Column({ type: 'text', nullable: true })
  public note?: string

  @Column({ type: 'jsonb', default: [] })
  public items!: WarehouseTransferItem[]

  @Column({ type: 'varchar', length: 255, name: 'created_by', nullable: true })
  public createdBy?: string

  @Column({ type: 'bigint', nullable: true, name: 'created_by_id' })
  public createdById?: number

  @Column({ type: 'uuid', nullable: true, name: 'idempotency_key' })
  public idempotencyKey?: string

  @Column({ type: 'varchar', length: 64, nullable: true, name: 'request_hash' })
  public requestHash?: string

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by_id' })
  public creator?: User

  @CreateDateColumn({ name: 'created_at' })
  public readonly createdAt!: Date

  @UpdateDateColumn({ name: 'updated_at' })
  public readonly updatedAt!: Date
}
