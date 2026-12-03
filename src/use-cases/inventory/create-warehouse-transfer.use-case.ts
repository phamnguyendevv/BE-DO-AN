import { Inject, Injectable } from '@nestjs/common'

import { DataSource } from 'typeorm'

import { StockMovementTypeEnum } from '@domain/entities/stock-movement.entity'
import {
  CreateWarehouseTransferInput,
  WarehouseTransferEntity,
  WarehouseTransferItem,
} from '@domain/entities/warehouse-transfer.entity'
import { EXCEPTIONS, IException } from '@domain/exceptions/exceptions.interface'
import {
  IRedisCacheService,
  REDIS_SERVICE,
} from '@domain/services/redis.interface'

import { ActivityLog } from '@infrastructure/databases/postgresql/entities/activity-log.entity'
import { Book } from '@infrastructure/databases/postgresql/entities/book.entity'
import { StockMovement } from '@infrastructure/databases/postgresql/entities/stock-movement.entity'
import { WarehouseStock } from '@infrastructure/databases/postgresql/entities/warehouse-stock.entity'
import { WarehouseTransfer } from '@infrastructure/databases/postgresql/entities/warehouse-transfer.entity'

import { hashRequest } from './idempotency.util'
import {
  generateNextCode,
  lockOrInitWarehouseStock,
  parseBookId,
  resolveWarehouse,
  syncBookTotalStock,
} from './stock.helper'

@Injectable()
export class CreateWarehouseTransferUseCase {
  constructor(
    @Inject(EXCEPTIONS)
    private readonly exceptionsService: IException,
    @Inject(REDIS_SERVICE)
    private readonly redisService: IRedisCacheService,
    private readonly dataSource: DataSource,
  ) {}

  async execute(
    dto: CreateWarehouseTransferInput,
  ): Promise<WarehouseTransferEntity> {
    if (!dto.fromWarehouseId || !dto.toWarehouseId) {
      throw this.exceptionsService.badRequestException({
        type: 'TransferValidationException',
        message: 'Vui lòng chọn cả kho nguồn và kho đích',
      })
    }

    if (Number(dto.fromWarehouseId) === Number(dto.toWarehouseId)) {
      throw this.exceptionsService.badRequestException({
        type: 'TransferValidationException',
        message: 'Kho nguồn và kho đích không được trùng nhau',
      })
    }

    if (!dto.lines || dto.lines.length === 0) {
      throw this.exceptionsService.badRequestException({
        type: 'TransferValidationException',
        message: 'Phiếu chuyển kho phải có ít nhất 1 sản phẩm',
      })
    }

    const aggregatedQty = new Map<number, number>()
    for (const line of dto.lines) {
      if (!line.quantity || line.quantity <= 0) {
        throw this.exceptionsService.badRequestException({
          type: 'TransferValidationException',
          message: 'Số lượng chuyển phải lớn hơn 0',
        })
      }
      const bookIdNum = parseBookId(line.bookId, this.exceptionsService)
      aggregatedQty.set(
        bookIdNum,
        (aggregatedQty.get(bookIdNum) ?? 0) + Number(line.quantity),
      )
    }

    const queryRunner = this.dataSource.createQueryRunner()
    await queryRunner.connect()
    await queryRunner.startTransaction()

    try {
      await queryRunner.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `transfer:${dto.createdById}:${dto.idempotencyKey}`,
      ])
      const requestHash = hashRequest({
        fromWarehouseId: dto.fromWarehouseId,
        toWarehouseId: dto.toWarehouseId,
        transferDate: dto.transferDate ?? null,
        note: dto.note ?? null,
        lines: dto.lines,
      })

      const existingTransfer = await queryRunner.manager.findOne(
        WarehouseTransfer,
        {
          where: {
            createdById: dto.createdById,
            idempotencyKey: dto.idempotencyKey,
          },
        },
      )
      if (existingTransfer) {
        if (existingTransfer.requestHash !== requestHash) {
          throw this.exceptionsService.badRequestException({
            type: 'IdempotencyKeyConflictException',
            message:
              'Mã yêu cầu đã được sử dụng cho nội dung phiếu chuyển kho khác',
          })
        }
        await queryRunner.commitTransaction()
        return existingTransfer
      }

      const fromWarehouse = await resolveWarehouse(
        queryRunner.manager,
        this.exceptionsService,
        Number(dto.fromWarehouseId),
        { allowInactive: true },
      )
      const toWarehouse = await resolveWarehouse(
        queryRunner.manager,
        this.exceptionsService,
        Number(dto.toWarehouseId),
      )

      const transferCode = await generateNextCode(
        queryRunner.manager,
        WarehouseTransfer,
        'TRF',
        3000,
      )

      const actorName = dto.createdBy || 'Admin'
      const items: WarehouseTransferItem[] = []
      let totalItems = 0

      // Sort book IDs to ensure consistent lock ordering across concurrent transfers
      const sortedBookIds = Array.from(aggregatedQty.keys()).sort(
        (a, b) => a - b,
      )

      for (const bookIdNum of sortedBookIds) {
        const qty = aggregatedQty.get(bookIdNum)!
        const book = await queryRunner.manager.findOne(Book, {
          where: { id: bookIdNum },
          lock: { mode: 'pessimistic_write' },
        })

        if (!book) {
          throw this.exceptionsService.notFoundException({
            type: 'BookNotFoundException',
            message: `Không tìm thấy sách với ID: ${bookIdNum}`,
          })
        }

        const fromWs = await lockOrInitWarehouseStock(
          queryRunner.manager,
          fromWarehouse,
          book,
        )
        const toWs = await lockOrInitWarehouseStock(
          queryRunner.manager,
          toWarehouse,
          book,
        )

        const fromBefore = Number(fromWs.stock)
        if (fromBefore < qty) {
          throw this.exceptionsService.badRequestException({
            type: 'StockShortageException',
            message: `Kho "${fromWarehouse.name}" chỉ còn ${fromBefore} cuốn "${book.title}" (yêu cầu chuyển ${qty})`,
          })
        }

        const fromAfter = fromBefore - qty
        fromWs.stock = fromAfter
        await queryRunner.manager.save(WarehouseStock, fromWs)

        const toBefore = Number(toWs.stock)
        const toAfter = toBefore + qty
        toWs.stock = toAfter
        await queryRunner.manager.save(WarehouseStock, toWs)

        await syncBookTotalStock(queryRunner.manager, book)

        await queryRunner.manager.save(
          StockMovement,
          queryRunner.manager.create(StockMovement, {
            warehouseId: fromWarehouse.id,
            warehouseName: fromWarehouse.name,
            bookId: book.id,
            bookTitle: book.title,
            type: StockMovementTypeEnum.TransferOut,
            quantity: -qty,
            beforeStock: fromBefore,
            afterStock: fromAfter,
            referenceCode: transferCode,
            note: `Chuyển từ [${fromWarehouse.name}] → [${toWarehouse.name}]${dto.note ? ` — ${dto.note}` : ''}`,
            createdBy: actorName,
            createdById: dto.createdById,
          }),
        )

        await queryRunner.manager.save(
          StockMovement,
          queryRunner.manager.create(StockMovement, {
            warehouseId: toWarehouse.id,
            warehouseName: toWarehouse.name,
            bookId: book.id,
            bookTitle: book.title,
            type: StockMovementTypeEnum.TransferIn,
            quantity: qty,
            beforeStock: toBefore,
            afterStock: toAfter,
            referenceCode: transferCode,
            note: `Nhận chuyển kho từ [${fromWarehouse.name}] → [${toWarehouse.name}]${dto.note ? ` — ${dto.note}` : ''}`,
            createdBy: actorName,
            createdById: dto.createdById,
          }),
        )

        items.push({
          bookId: book.id,
          title: book.title,
          quantity: qty,
        })
        totalItems += qty
      }

      const transfer = queryRunner.manager.create(WarehouseTransfer, {
        transferCode,
        fromWarehouseId: fromWarehouse.id,
        fromWarehouseName: fromWarehouse.name,
        toWarehouseId: toWarehouse.id,
        toWarehouseName: toWarehouse.name,
        transferDate: dto.transferDate
          ? new Date(dto.transferDate)
          : new Date(),
        totalItems,
        note: dto.note || '',
        items,
        createdBy: actorName,
        createdById: dto.createdById,
        idempotencyKey: dto.idempotencyKey,
        requestHash,
      })

      const savedTransfer = await queryRunner.manager.save(
        WarehouseTransfer,
        transfer,
      )

      await queryRunner.manager.save(
        ActivityLog,
        queryRunner.manager.create(ActivityLog, {
          actorId: dto.createdById,
          actorName,
          action: 'TRANSFER',
          resourceType: 'WarehouseTransfer',
          resourceId: String(savedTransfer.id),
          description: `Chuyển kho ${savedTransfer.transferCode}: ${fromWarehouse.name} → ${toWarehouse.name} (${totalItems} cuốn)`,
          metadata: {
            transferCode,
            fromWarehouseId: fromWarehouse.id,
            fromWarehouseName: fromWarehouse.name,
            toWarehouseId: toWarehouse.id,
            toWarehouseName: toWarehouse.name,
            totalItems,
            items,
          },
        }),
      )

      await queryRunner.commitTransaction()
      await this.redisService.delPattern('books:*')

      return savedTransfer
    } catch (err) {
      await queryRunner.rollbackTransaction()
      throw err
    } finally {
      await queryRunner.release()
    }
  }
}
