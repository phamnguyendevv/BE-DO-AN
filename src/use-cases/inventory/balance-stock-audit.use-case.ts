import { Inject, Injectable } from '@nestjs/common'

import { DataSource } from 'typeorm'

import {
  StockAuditEntity,
  StockAuditStatusEnum,
} from '@domain/entities/stock-audit.entity'
import { StockMovementTypeEnum } from '@domain/entities/stock-movement.entity'
import { EXCEPTIONS, IException } from '@domain/exceptions/exceptions.interface'
import {
  IRedisCacheService,
  REDIS_SERVICE,
} from '@domain/services/redis.interface'

import { ActivityLog } from '@infrastructure/databases/postgresql/entities/activity-log.entity'
import { Book } from '@infrastructure/databases/postgresql/entities/book.entity'
import { StockAudit } from '@infrastructure/databases/postgresql/entities/stock-audit.entity'
import { StockMovement } from '@infrastructure/databases/postgresql/entities/stock-movement.entity'
import { WarehouseStock } from '@infrastructure/databases/postgresql/entities/warehouse-stock.entity'

import {
  lockOrInitWarehouseStock,
  resolveWarehouse,
  syncBookTotalStock,
} from './stock.helper'

@Injectable()
export class BalanceStockAuditUseCase {
  constructor(
    private readonly dataSource: DataSource,
    @Inject(EXCEPTIONS)
    private readonly exceptionsService: IException,
    @Inject(REDIS_SERVICE)
    private readonly redisService: IRedisCacheService,
  ) {}

  async execute(
    auditId: number,
    balancedBy = 'Admin',
    balancedById?: number,
  ): Promise<StockAuditEntity> {
    const queryRunner = this.dataSource.createQueryRunner()
    await queryRunner.connect()
    await queryRunner.startTransaction()

    try {
      const audit = await queryRunner.manager.findOne(StockAudit, {
        where: { id: auditId },
        lock: { mode: 'pessimistic_write' },
      })

      if (!audit) {
        throw this.exceptionsService.notFoundException({
          type: 'StockAuditNotFoundException',
          message: `Không tìm thấy phiếu kiểm kê có ID = ${auditId}`,
        })
      }

      if (audit.status === StockAuditStatusEnum.Balanced) {
        throw this.exceptionsService.badRequestException({
          type: 'StockAuditAlreadyBalancedException',
          message: 'Phiếu kiểm kê này đã được cân bằng kho trước đó!',
        })
      }

      const warehouse = await resolveWarehouse(
        queryRunner.manager,
        this.exceptionsService,
        audit.warehouseId,
      )

      const sortedItems = [...(audit.items || [])].sort(
        (a, b) => Number(a.bookId) - Number(b.bookId),
      )

      const updatedItems = []
      for (const item of sortedItems) {
        const bookId = Number(item.bookId)
        if (!bookId) continue

        const book = await queryRunner.manager.findOne(Book, {
          where: { id: bookId },
          lock: { mode: 'pessimistic_write' },
        })

        if (!book) continue

        const ws = await lockOrInitWarehouseStock(
          queryRunner.manager,
          warehouse,
          book,
        )

        const beforeStock = Number(ws.stock)
        const afterStock = Math.max(0, Number(item.actualStock))
        const diff = afterStock - beforeStock

        ws.stock = afterStock
        await queryRunner.manager.save(WarehouseStock, ws)

        await syncBookTotalStock(queryRunner.manager, book)

        if (diff !== 0) {
          const movement = queryRunner.manager.create(StockMovement, {
            warehouseId: warehouse.id,
            warehouseName: warehouse.name,
            bookId: book.id,
            bookTitle: book.title,
            type: StockMovementTypeEnum.Adjust,
            quantity: diff,
            beforeStock,
            afterStock,
            referenceCode: audit.auditCode,
            note: `Cân bằng kiểm kê [${warehouse.name}] [${audit.auditCode}]: ${diff > 0 ? '+' : ''}${diff} cuốn.${item.reason ? ` (Lý do: ${item.reason})` : ''}`,
            createdBy: balancedBy,
            createdById: balancedById,
          })
          await queryRunner.manager.save(StockMovement, movement)
        }

        updatedItems.push({
          ...item,
          systemStock: beforeStock,
          actualStock: afterStock,
          diffQuantity: diff,
        })
      }

      audit.warehouseId = warehouse.id
      audit.warehouseName = warehouse.name
      audit.items = updatedItems
      audit.totalSystemStock = updatedItems.reduce(
        (s, it) => s + it.systemStock,
        0,
      )
      audit.totalActualStock = updatedItems.reduce(
        (s, it) => s + it.actualStock,
        0,
      )
      audit.totalDiff = updatedItems.reduce((s, it) => s + it.diffQuantity, 0)
      audit.status = StockAuditStatusEnum.Balanced
      audit.balancedAt = new Date()
      audit.auditedBy = balancedBy || audit.auditedBy
      if (balancedById) audit.auditedById = balancedById

      const savedAudit = await queryRunner.manager.save(StockAudit, audit)

      await queryRunner.manager.save(
        ActivityLog,
        queryRunner.manager.create(ActivityLog, {
          actorId: balancedById,
          actorName: balancedBy,
          action: 'BALANCE',
          resourceType: 'StockAudit',
          resourceId: String(savedAudit.id),
          description: `Cân bằng kiểm kê ${savedAudit.auditCode} tại ${warehouse.name} (chênh lệch ${savedAudit.totalDiff >= 0 ? '+' : ''}${savedAudit.totalDiff} cuốn)`,
          metadata: {
            warehouseId: warehouse.id,
            warehouseName: warehouse.name,
            totalDiff: savedAudit.totalDiff,
          },
        }),
      )

      await queryRunner.commitTransaction()

      await this.redisService.delPattern('books:*')

      return savedAudit
    } catch (error) {
      await queryRunner.rollbackTransaction()
      throw error
    } finally {
      await queryRunner.release()
    }
  }
}
