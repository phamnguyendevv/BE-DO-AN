import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'

import { Repository } from 'typeorm'

import { StockAuditEntity } from '@domain/entities/stock-audit.entity'
import { IStockAuditRepositoryInterface } from '@domain/repositories/stock-audit.repository.interface'

import { StockAudit } from '../entities/stock-audit.entity'

@Injectable()
export class StockAuditRepository implements IStockAuditRepositoryInterface {
  constructor(
    @InjectRepository(StockAudit)
    private readonly auditRepository: Repository<StockAudit>,
  ) {}

  async createAudit(
    audit: Partial<StockAuditEntity>,
  ): Promise<StockAuditEntity> {
    const created = this.auditRepository.create(audit)
    return await this.auditRepository.save(created)
  }

  async getAudits(params?: {
    page?: number
    size?: number
    warehouseId?: number
    status?: string
    search?: string
  }): Promise<{
    data: StockAuditEntity[]
    pagination: { total: number; page: number; size: number }
  }> {
    const page = params?.page || 1
    const size = params?.size || 50
    const skip = (page - 1) * size

    const query = this.auditRepository
      .createQueryBuilder('sa')
      .skip(skip)
      .take(size)
      .orderBy('sa.createdAt', 'DESC')
      .addOrderBy('sa.id', 'DESC')

    if (params?.warehouseId) {
      query.andWhere('sa.warehouseId = :warehouseId', {
        warehouseId: params.warehouseId,
      })
    }

    if (params?.status && params.status !== 'all') {
      query.andWhere('sa.status = :status', { status: params.status })
    }

    if (params?.search) {
      query.andWhere(
        '(sa.title ILIKE :search OR sa.auditCode ILIKE :search OR sa.warehouseName ILIKE :search)',
        { search: `%${params.search}%` },
      )
    }

    const [data, total] = await query.getManyAndCount()

    return {
      data,
      pagination: { total, page, size },
    }
  }

  async getAuditById(id: number): Promise<StockAuditEntity | null> {
    return await this.auditRepository.findOne({ where: { id } })
  }

  async updateAudit(
    id: number,
    payload: Partial<StockAuditEntity>,
  ): Promise<StockAuditEntity> {
    await this.auditRepository.update(id, payload as any)
    const updated = await this.getAuditById(id)
    if (!updated) throw new Error('Stock audit not found after update')
    return updated
  }
}
