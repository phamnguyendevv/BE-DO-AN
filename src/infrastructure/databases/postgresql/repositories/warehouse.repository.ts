import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'

import { Repository } from 'typeorm'

import {
  UpdateWarehouseInput,
  WarehouseEntity,
} from '@domain/entities/warehouse.entity'
import {
  IWarehouseRepositoryInterface,
  WarehouseWithStats,
} from '@domain/repositories/warehouse.repository.interface'

import { WarehouseStock } from '../entities/warehouse-stock.entity'
import { Warehouse } from '../entities/warehouse.entity'

@Injectable()
export class WarehouseRepository implements IWarehouseRepositoryInterface {
  constructor(
    @InjectRepository(Warehouse)
    private readonly warehouseRepository: Repository<Warehouse>,
    @InjectRepository(WarehouseStock)
    private readonly warehouseStockRepository: Repository<WarehouseStock>,
  ) {}

  async findAll(): Promise<WarehouseEntity[]> {
    return await this.warehouseRepository.find({
      order: { isDefault: 'DESC', id: 'ASC' },
    })
  }

  async findAllWithStats(): Promise<WarehouseWithStats[]> {
    const warehouses = await this.findAll()
    const rows = await this.warehouseStockRepository
      .createQueryBuilder('ws')
      .innerJoin('ws.book', 'b')
      .select('ws.warehouseId', 'warehouseId')
      .addSelect(
        'COUNT(CASE WHEN ws.stock > 0 THEN 1 END)',
        'totalTitles',
      )
      .addSelect('COALESCE(SUM(ws.stock), 0)', 'totalStock')
      .addSelect(
        'COALESCE(SUM(ws.stock * b.purchasePrice), 0)',
        'inventoryValue',
      )
      .groupBy('ws.warehouseId')
      .getRawMany<{
        warehouseId: string | number
        totalTitles: string | number
        totalStock: string | number
        inventoryValue: string | number
      }>()

    const statsMap = new Map(
      rows.map((r) => [
        Number(r.warehouseId),
        {
          totalTitles: Number(r.totalTitles || 0),
          totalStock: Number(r.totalStock || 0),
          inventoryValue: Number(r.inventoryValue || 0),
        },
      ]),
    )

    return warehouses.map((wh) => {
      const s = statsMap.get(Number(wh.id)) ?? {
        totalTitles: 0,
        totalStock: 0,
        inventoryValue: 0,
      }
      return {
        ...wh,
        id: Number(wh.id),
        ...s,
      }
    })
  }

  async findById(id: number): Promise<WarehouseEntity | null> {
    const wh = await this.warehouseRepository.findOne({ where: { id } })
    return wh ?? null
  }

  async findByCode(code: string): Promise<WarehouseEntity | null> {
    const wh = await this.warehouseRepository.findOne({ where: { code } })
    return wh ?? null
  }

  async findDefault(): Promise<WarehouseEntity | null> {
    const def = await this.warehouseRepository.findOne({
      where: { isDefault: true, isActive: true },
      order: { id: 'ASC' },
    })
    if (def) return def
    const fallback = await this.warehouseRepository.findOne({
      where: { isActive: true },
      order: { id: 'ASC' },
    })
    return fallback ?? null
  }

  async updateWarehouse(
    id: number,
    payload: UpdateWarehouseInput,
  ): Promise<WarehouseEntity | null> {
    await this.warehouseRepository.update({ id }, payload)
    return await this.findById(id)
  }
}
