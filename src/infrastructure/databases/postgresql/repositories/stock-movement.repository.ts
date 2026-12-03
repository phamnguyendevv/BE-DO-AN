import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'

import { Repository } from 'typeorm'

import { IPaginationParams } from '@domain/entities/search.entity'
import { StockMovementEntity } from '@domain/entities/stock-movement.entity'
import {
  ISearchStockMovementParams,
  IStockMovementRepositoryInterface,
} from '@domain/repositories/stock-movement.repository.interface'

import { StockMovement } from '../entities/stock-movement.entity'
import { toInclusiveEndDate } from './date-filter.util'

@Injectable()
export class StockMovementRepository
  implements IStockMovementRepositoryInterface
{
  constructor(
    @InjectRepository(StockMovement)
    private readonly movementRepository: Repository<StockMovement>,
  ) {}

  async findMovements({
    search,
    size,
    page,
    warehouseId,
    bookId,
    type,
    startDate,
    endDate,
  }: ISearchStockMovementParams): Promise<{
    data: StockMovementEntity[]
    pagination: IPaginationParams
  }> {
    const limit = size || 50
    const currentPage = page || 1

    const query = this.movementRepository
      .createQueryBuilder('sm')
      .take(limit)
      .skip((currentPage - 1) * limit)
      .orderBy('sm.createdAt', 'DESC')
      .addOrderBy('sm.id', 'DESC')

    if (search) {
      query.andWhere(
        '(sm.bookTitle ILIKE :search OR sm.referenceCode ILIKE :search OR sm.warehouseName ILIKE :search OR sm.note ILIKE :search OR sm.createdBy ILIKE :search)',
        { search: `%${search}%` },
      )
    }

    if (warehouseId) {
      query.andWhere('sm.warehouseId = :warehouseId', { warehouseId })
    }

    if (bookId) {
      query.andWhere('sm.bookId = :bookId', { bookId })
    }

    if (type) {
      query.andWhere('sm.type = :type', { type })
    }

    if (startDate) {
      query.andWhere('sm.createdAt >= :startDate', {
        startDate: new Date(startDate),
      })
    }

    if (endDate) {
      query.andWhere('sm.createdAt <= :endDate', {
        endDate: toInclusiveEndDate(endDate),
      })
    }

    const [data, total] = await query.getManyAndCount()

    return {
      data,
      pagination: {
        total,
        page: currentPage,
        size: limit,
      },
    }
  }

  async createMovement(
    movement: Partial<StockMovementEntity>,
  ): Promise<StockMovementEntity> {
    const newMovement = this.movementRepository.create(movement)
    return await this.movementRepository.save(newMovement)
  }

  async getMovementStats(params: {
    warehouseId?: number
    startDate?: Date
    endDate?: Date
  }): Promise<{
    totalImportQty: number
    totalExportQty: number
    totalSaleQty: number
    totalRestockQty: number
    totalAdjustQty: number
    totalTransferInQty: number
    totalTransferOutQty: number
  }> {
    const query = this.movementRepository.createQueryBuilder('sm')

    if (params.warehouseId) {
      query.andWhere('sm.warehouseId = :warehouseId', {
        warehouseId: params.warehouseId,
      })
    }

    if (params.startDate) {
      query.andWhere('sm.createdAt >= :startDate', {
        startDate: params.startDate,
      })
    }

    if (params.endDate) {
      query.andWhere('sm.createdAt <= :endDate', {
        endDate: toInclusiveEndDate(params.endDate),
      })
    }

    const rows = await query
      .select('sm.type', 'type')
      .addSelect('SUM(ABS(sm.quantity))', 'totalQty')
      .addSelect('SUM(sm.quantity)', 'netQty')
      .groupBy('sm.type')
      .getRawMany()

    let totalImportQty = 0
    let totalExportQty = 0
    let totalSaleQty = 0
    let totalRestockQty = 0
    let totalAdjustQty = 0
    let totalTransferInQty = 0
    let totalTransferOutQty = 0

    for (const r of rows) {
      const q = Number(r.totalQty || 0)
      if (r.type === 'IMPORT') totalImportQty = q
      else if (r.type === 'EXPORT') totalExportQty = q
      else if (r.type === 'SALE') totalSaleQty = q
      else if (r.type === 'RESTOCK') totalRestockQty = q
      else if (r.type === 'ADJUST') totalAdjustQty = Number(r.netQty || 0)
      else if (r.type === 'TRANSFER_IN') totalTransferInQty = q
      else if (r.type === 'TRANSFER_OUT') totalTransferOutQty = q
    }

    return {
      totalImportQty,
      totalExportQty,
      totalSaleQty,
      totalRestockQty,
      totalAdjustQty,
      totalTransferInQty,
      totalTransferOutQty,
    }
  }
}
