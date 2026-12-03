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

import { Book } from './book.entity'
import { Warehouse } from './warehouse.entity'

@Entity('warehouse_stocks')
@Index('UQ_warehouse_stocks_warehouse_book', ['warehouseId', 'bookId'], {
  unique: true,
})
@Index('IDX_warehouse_stocks_book_id', ['bookId'])
export class WarehouseStock {
  @PrimaryGeneratedColumn({
    type: 'bigint',
    primaryKeyConstraintName: 'PK_warehouse_stocks_id',
  })
  public readonly id!: number

  @Column({ type: 'bigint', name: 'warehouse_id' })
  public warehouseId!: number

  @ManyToOne(() => Warehouse, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'warehouse_id' })
  public warehouse?: Warehouse

  @Column({ type: 'bigint', name: 'book_id' })
  public bookId!: number

  @ManyToOne(() => Book, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'book_id' })
  public book?: Book

  @Column({ type: 'int', default: 0 })
  public stock!: number

  @CreateDateColumn({ name: 'created_at' })
  public readonly createdAt!: Date

  @UpdateDateColumn({ name: 'updated_at' })
  public readonly updatedAt!: Date
}
