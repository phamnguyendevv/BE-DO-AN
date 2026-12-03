import { Inject, Injectable } from '@nestjs/common'

import { DataSource } from 'typeorm'

import {
  CreateStockAuditInput,
  StockAuditEntity,
  StockAuditItemEntity,
  StockAuditStatusEnum,
} from '@domain/entities/stock-audit.entity'
import { EXCEPTIONS, IException } from '@domain/exceptions/exceptions.interface'
import {
  IStockAuditRepositoryInterface,
  STOCK_AUDIT_REPOSITORY,
} from '@domain/repositories/stock-audit.repository.interface'

import { Book } from '@infrastructure/databases/postgresql/entities/book.entity'
import { StockAudit } from '@infrastructure/databases/postgresql/entities/stock-audit.entity'
import { WarehouseStock } from '@infrastructure/databases/postgresql/entities/warehouse-stock.entity'

import {
  generateNextCode,
  parseBookId,
  resolveWarehouse,
} from './stock.helper'

@Injectable()
export class CreateStockAuditUseCase {
  constructor(
    @Inject(STOCK_AUDIT_REPOSITORY)
    private readonly auditRepository: IStockAuditRepositoryInterface,
    @Inject(EXCEPTIONS)
    private readonly exceptionsService: IException,
    private readonly dataSource: DataSource,
  ) {}

  async execute(dto: CreateStockAuditInput): Promise<StockAuditEntity> {
    if (!dto.items || dto.items.length === 0) {
      throw this.exceptionsService.badRequestException({
        type: 'StockAuditValidationException',
        message: 'Phiếu kiểm kê phải có ít nhất 1 sản phẩm',
      })
    }

    const dedupMap = new Map<
      number,
      { actualStock: number; reason?: string }
    >()
    for (const item of dto.items) {
      const bookId = parseBookId(item.bookId, this.exceptionsService)
      const actualStock = Number(item.actualStock)
      if (isNaN(actualStock) || actualStock < 0) {
        throw this.exceptionsService.badRequestException({
          type: 'StockAuditValidationException',
          message: 'Tồn thực tế không thể âm hoặc không hợp lệ',
        })
      }
      dedupMap.set(bookId, {
        actualStock,
        reason: item.reason,
      })
    }

    const queryRunner = this.dataSource.createQueryRunner()
    await queryRunner.connect()
    await queryRunner.startTransaction()

    try {
      const warehouse = await resolveWarehouse(
        queryRunner.manager,
        this.exceptionsService,
        dto.warehouseId,
      )

      const auditCode = await generateNextCode(
        queryRunner.manager,
        StockAudit,
        'AUD',
        4000,
      )
      const auditDate = dto.auditDate || new Date().toISOString()
      const title =
        dto.title ||
        `Kiểm kê [${warehouse.name}] ngày ${new Date().toLocaleDateString('vi-VN')}`

      const items: StockAuditItemEntity[] = []

      for (const [bookId, input] of dedupMap.entries()) {
        const book = await queryRunner.manager.findOne(Book, {
          where: { id: bookId },
        })
        if (!book) {
          throw this.exceptionsService.notFoundException({
            type: 'BookNotFoundException',
            message: `Không tìm thấy sách với ID: ${bookId}`,
          })
        }

        const ws = await queryRunner.manager.findOne(WarehouseStock, {
          where: { warehouseId: warehouse.id, bookId: book.id },
        })
        const systemStock = ws
          ? Number(ws.stock)
          : warehouse.isDefault
            ? Number(book.stock || 0)
            : 0

        items.push({
          bookId: Number(book.id),
          title: book.title,
          systemStock,
          actualStock: input.actualStock,
          diffQuantity: input.actualStock - systemStock,
          reason: input.reason,
        })
      }

      const totalSystemStock = items.reduce((s, it) => s + it.systemStock, 0)
      const totalActualStock = items.reduce((s, it) => s + it.actualStock, 0)
      const totalDiff = items.reduce((s, it) => s + it.diffQuantity, 0)

      const created = queryRunner.manager.create(StockAudit, {
        auditCode,
        warehouseId: warehouse.id,
        warehouseName: warehouse.name,
        title,
        auditDate,
        status: StockAuditStatusEnum.Draft,
        items,
        totalSystemStock,
        totalActualStock,
        totalDiff,
        note: dto.note,
        auditedBy: dto.auditedBy || 'Admin',
        auditedById: dto.auditedById,
      })

      const saved = await queryRunner.manager.save(StockAudit, created)
      await queryRunner.commitTransaction()
      return saved
    } catch (error) {
      await queryRunner.rollbackTransaction()
      throw error
    } finally {
      await queryRunner.release()
    }
  }
}
