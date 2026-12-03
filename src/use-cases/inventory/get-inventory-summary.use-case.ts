import { Inject, Injectable } from '@nestjs/common'

import { DataSource } from 'typeorm'

import {
  IStockMovementRepositoryInterface,
  STOCK_MOVEMENT_REPOSITORY,
} from '@domain/repositories/stock-movement.repository.interface'
import {
  IWarehouseRepositoryInterface,
  WAREHOUSE_REPOSITORY,
} from '@domain/repositories/warehouse.repository.interface'

import { Book } from '@infrastructure/databases/postgresql/entities/book.entity'
import { WarehouseStock } from '@infrastructure/databases/postgresql/entities/warehouse-stock.entity'

@Injectable()
export class GetInventorySummaryUseCase {
  constructor(
    @Inject(STOCK_MOVEMENT_REPOSITORY)
    private readonly stockMovementRepository: IStockMovementRepositoryInterface,
    @Inject(WAREHOUSE_REPOSITORY)
    private readonly warehouseRepository: IWarehouseRepositoryInterface,
    private readonly dataSource: DataSource,
  ) {}

  async execute(warehouseId?: number) {
    const warehouses = await this.warehouseRepository.findAllWithStats()
    const movements = await this.stockMovementRepository.getMovementStats({
      warehouseId,
    })

    if (warehouseId) {
      const wsRepo = this.dataSource.getRepository(WarehouseStock)
      const raw = await wsRepo
        .createQueryBuilder('ws')
        .innerJoin('ws.book', 'b')
        .where('ws.warehouseId = :warehouseId', { warehouseId })
        .select('COUNT(CASE WHEN ws.stock > 0 THEN 1 END)', 'totalTitles')
        .addSelect('COALESCE(SUM(ws.stock), 0)', 'totalStock')
        .addSelect(
          'COALESCE(SUM(ws.stock * b.purchasePrice), 0)',
          'inventoryValue',
        )
        .addSelect(
          'COUNT(CASE WHEN ws.stock > 0 AND ws.stock <= b.minStock THEN 1 END)',
          'lowStockCount',
        )
        .addSelect(
          'COUNT(CASE WHEN ws.stock <= 0 THEN 1 END)',
          'outOfStockCount',
        )
        .getRawOne()

      return {
        totalTitles: Number(raw?.totalTitles || 0),
        totalStock: Number(raw?.totalStock || 0),
        inventoryValue: Number(raw?.inventoryValue || 0),
        lowStockCount: Number(raw?.lowStockCount || 0),
        outOfStockCount: Number(raw?.outOfStockCount || 0),
        stats: movements,
        warehouses,
      }
    }

    const bookRepo = this.dataSource.getRepository(Book)
    const raw = await bookRepo
      .createQueryBuilder('b')
      .select('COUNT(b.id)', 'totalTitles')
      .addSelect('COALESCE(SUM(b.stock), 0)', 'totalStock')
      .addSelect('COALESCE(SUM(b.stock * b.purchasePrice), 0)', 'inventoryValue')
      .addSelect(
        `COUNT(CASE WHEN b.status = 'LOW_STOCK' THEN 1 END)`,
        'lowStockCount',
      )
      .addSelect(
        `COUNT(CASE WHEN b.status = 'OUT_OF_STOCK' THEN 1 END)`,
        'outOfStockCount',
      )
      .getRawOne()

    return {
      totalTitles: Number(raw?.totalTitles || 0),
      totalStock: Number(raw?.totalStock || 0),
      inventoryValue: Number(raw?.inventoryValue || 0),
      lowStockCount: Number(raw?.lowStockCount || 0),
      outOfStockCount: Number(raw?.outOfStockCount || 0),
      stats: movements,
      warehouses,
    }
  }
}
