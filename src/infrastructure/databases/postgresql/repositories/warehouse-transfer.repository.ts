import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'

import { Repository } from 'typeorm'

import { IPaginationParams } from '@domain/entities/search.entity'
import { WarehouseTransferEntity } from '@domain/entities/warehouse-transfer.entity'
import {
  ISearchWarehouseTransferParams,
  IWarehouseTransferRepositoryInterface,
} from '@domain/repositories/warehouse-transfer.repository.interface'

import { WarehouseTransfer } from '../entities/warehouse-transfer.entity'
import { toInclusiveEndDate } from './date-filter.util'

@Injectable()
export class WarehouseTransferRepository
  implements IWarehouseTransferRepositoryInterface
{
  constructor(
    @InjectRepository(WarehouseTransfer)
    private readonly transferRepository: Repository<WarehouseTransfer>,
  ) {}

  async findTransfers({
    search,
    size,
    page,
    fromWarehouseId,
    toWarehouseId,
    warehouseId,
    startDate,
    endDate,
  }: ISearchWarehouseTransferParams): Promise<{
    data: WarehouseTransferEntity[]
    pagination: IPaginationParams
  }> {
    const limit = size || 50
    const currentPage = page || 1

    const query = this.transferRepository
      .createQueryBuilder('t')
      .take(limit)
      .skip((currentPage - 1) * limit)
      .orderBy('t.transferDate', 'DESC')
      .addOrderBy('t.id', 'DESC')

    if (search) {
      query.andWhere(
        '(t.transferCode ILIKE :search OR t.fromWarehouseName ILIKE :search OR t.toWarehouseName ILIKE :search OR t.note ILIKE :search OR t.createdBy ILIKE :search)',
        { search: `%${search}%` },
      )
    }

    if (fromWarehouseId) {
      query.andWhere('t.fromWarehouseId = :fromWarehouseId', {
        fromWarehouseId,
      })
    }

    if (toWarehouseId) {
      query.andWhere('t.toWarehouseId = :toWarehouseId', { toWarehouseId })
    }

    if (warehouseId) {
      query.andWhere(
        '(t.fromWarehouseId = :warehouseId OR t.toWarehouseId = :warehouseId)',
        { warehouseId },
      )
    }

    if (startDate) {
      query.andWhere('t.transferDate >= :startDate', {
        startDate: new Date(startDate),
      })
    }

    if (endDate) {
      query.andWhere('t.transferDate <= :endDate', {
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

  async findTransferById(id: number): Promise<WarehouseTransferEntity | null> {
    const transfer = await this.transferRepository.findOne({ where: { id } })
    return transfer ?? null
  }
}
