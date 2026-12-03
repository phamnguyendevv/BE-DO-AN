import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm'

import { StockMovementType } from '@domain/entities/stock-movement.entity'

import { Book } from './book.entity'
import { User } from './user.entity'
import { Warehouse } from './warehouse.entity'

@Entity('stock_movements')
@Index('IDX_stock_movements_warehouse_id', ['warehouseId'])
@Index('IDX_stock_movements_book_id', ['bookId'])
@Index('IDX_stock_movements_created_by_id', ['createdById'])
@Index('IDX_stock_movements_created_at', ['createdAt'])
export class StockMovement {
  @PrimaryGeneratedColumn({
    type: 'bigint',
    primaryKeyConstraintName: 'PK_stock_movements_id',
  })
  public readonly id!: number

  @Column({ type: 'bigint', name: 'warehouse_id', nullable: true })
  public warehouseId?: number

  @ManyToOne(() => Warehouse, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'warehouse_id' })
  public warehouse?: Warehouse

  @Column({
    type: 'varchar',
    length: 255,
    name: 'warehouse_name',
    nullable: true,
  })
  public warehouseName?: string

  @Column({ type: 'bigint', name: 'book_id' })
  public bookId!: number

  @ManyToOne(() => Book, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'book_id' })
  public book?: Book

  @Column({ type: 'varchar', length: 255, name: 'book_title' })
  public bookTitle!: string

  @Column({ type: 'varchar', length: 50 })
  public type!: StockMovementType

  @Column({ type: 'int' })
  public quantity!: number

  @Column({ type: 'int', name: 'before_stock', default: 0 })
  public beforeStock!: number

  @Column({ type: 'int', name: 'after_stock', default: 0 })
  public afterStock!: number

  @Column({
    type: 'varchar',
    length: 100,
    name: 'reference_code',
    nullable: true,
  })
  public referenceCode?: string

  @Column({ type: 'text', nullable: true })
  public note?: string

  @Column({ type: 'varchar', length: 255, name: 'created_by', nullable: true })
  public createdBy?: string

  @Column({ type: 'bigint', nullable: true, name: 'created_by_id' })
  public createdById?: number

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by_id' })
  public creator?: User

  @CreateDateColumn({ name: 'created_at' })
  public readonly createdAt!: Date
}
