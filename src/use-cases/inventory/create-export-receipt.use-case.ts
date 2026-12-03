import { Inject, Injectable } from '@nestjs/common'

import { DataSource } from 'typeorm'

import {
  CreateExportReceiptInput,
  ExportReceiptEntity,
  ExportReceiptItem,
} from '@domain/entities/export-receipt.entity'
import { StockMovementTypeEnum } from '@domain/entities/stock-movement.entity'
import { EXCEPTIONS, IException } from '@domain/exceptions/exceptions.interface'
import {
  BOOK_REPOSITORY,
  IBookRepositoryInterface,
} from '@domain/repositories/book.repository.interface'
import {
  EXPORT_RECEIPT_REPOSITORY,
  IExportReceiptRepositoryInterface,
} from '@domain/repositories/export-receipt.repository.interface'
import {
  IStockMovementRepositoryInterface,
  STOCK_MOVEMENT_REPOSITORY,
} from '@domain/repositories/stock-movement.repository.interface'
import {
  IRedisCacheService,
  REDIS_SERVICE,
} from '@domain/services/redis.interface'

import { ActivityLog } from '@infrastructure/databases/postgresql/entities/activity-log.entity'
import { Book } from '@infrastructure/databases/postgresql/entities/book.entity'
import { BookstoreOrder } from '@infrastructure/databases/postgresql/entities/bookstore-order.entity'
import { ExportReceipt } from '@infrastructure/databases/postgresql/entities/export-receipt.entity'
import { StockMovement } from '@infrastructure/databases/postgresql/entities/stock-movement.entity'
import { WarehouseStock } from '@infrastructure/databases/postgresql/entities/warehouse-stock.entity'

import { hashRequest } from './idempotency.util'
import {
  generateNextCode,
  lockOrInitWarehouseStock,
  parseBookId,
  resolveWarehouse,
  syncBookTotalStock,
} from './stock.helper'

@Injectable()
export class CreateExportReceiptUseCase {
  constructor(
    @Inject(EXPORT_RECEIPT_REPOSITORY)
    private readonly exportReceiptRepository: IExportReceiptRepositoryInterface,
    @Inject(BOOK_REPOSITORY)
    private readonly bookRepository: IBookRepositoryInterface,
    @Inject(STOCK_MOVEMENT_REPOSITORY)
    private readonly stockMovementRepository: IStockMovementRepositoryInterface,
    @Inject(EXCEPTIONS)
    private readonly exceptionsService: IException,
    @Inject(REDIS_SERVICE)
    private readonly redisService: IRedisCacheService,
    private readonly dataSource: DataSource,
  ) {}

  async execute(dto: CreateExportReceiptInput): Promise<ExportReceiptEntity> {
    if (!dto.reason || dto.reason.trim().length === 0) {
      throw this.exceptionsService.badRequestException({
        type: 'InventoryValidationException',
        message: 'Vui lòng nhập lý do xuất kho',
      })
    }

    if (!dto.lines || dto.lines.length === 0) {
      throw this.exceptionsService.badRequestException({
        type: 'InventoryValidationException',
        message: 'Phiếu xuất phải có ít nhất 1 sản phẩm',
      })
    }

    const aggregated = new Map<
      number,
      { quantity: number; price?: number }
    >()
    for (const line of dto.lines) {
      if (!line.quantity || line.quantity <= 0) {
        throw this.exceptionsService.badRequestException({
          type: 'InventoryValidationException',
          message: 'Số lượng xuất phải lớn hơn 0',
        })
      }
      const bookIdNum = parseBookId(line.bookId, this.exceptionsService)
      const current = aggregated.get(bookIdNum)
      aggregated.set(bookIdNum, {
        quantity: (current?.quantity ?? 0) + Number(line.quantity),
        price: line.price ?? current?.price,
      })
    }

    const queryRunner = this.dataSource.createQueryRunner()
    await queryRunner.connect()
    await queryRunner.startTransaction()

    try {
      await queryRunner.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `export:${dto.createdById}:${dto.idempotencyKey}`,
      ])
      const requestHash = hashRequest({
        warehouseId: dto.warehouseId ?? null,
        orderId: dto.orderId ?? null,
        reason: dto.reason,
        exportDate: dto.exportDate ?? null,
        note: dto.note ?? null,
        lines: dto.lines,
      })
      const existingReceipt = await queryRunner.manager.findOne(ExportReceipt, {
        where: {
          createdById: dto.createdById,
          idempotencyKey: dto.idempotencyKey,
        },
      })
      if (existingReceipt) {
        if (existingReceipt.requestHash !== requestHash) {
          throw this.exceptionsService.badRequestException({
            type: 'IdempotencyKeyConflictException',
            message: 'Mã yêu cầu đã được sử dụng cho nội dung phiếu xuất khác',
          })
        }
        await queryRunner.commitTransaction()
        return existingReceipt
      }

      if (dto.orderId !== undefined && dto.orderId !== null) {
        const linkedOrder = await queryRunner.manager.findOne(BookstoreOrder, {
          where: { id: dto.orderId },
        })
        if (!linkedOrder) {
          throw this.exceptionsService.notFoundException({
            type: 'OrderNotFoundException',
            message: `Không tìm thấy đơn hàng liên kết với ID: ${dto.orderId}`,
          })
        }
        throw this.exceptionsService.badRequestException({
          type: 'DuplicateOrderStockDeductionException',
          message: `Đơn hàng ${linkedOrder.orderCode} đã được trừ tồn kho tự động khi tạo đơn. Không thể tạo phiếu xuất kho trừ tồn thêm lần nữa.`,
        })
      }

      const warehouse = await resolveWarehouse(
        queryRunner.manager,
        this.exceptionsService,
        dto.warehouseId,
      )

      const receiptCode = await generateNextCode(
        queryRunner.manager,
        ExportReceipt,
        'EXP',
        2000,
      )

      const actorName = dto.createdBy || 'Admin'
      const items: ExportReceiptItem[] = []
      let totalItems = 0

      const sortedBookIds = Array.from(aggregated.keys()).sort((a, b) => a - b)

      for (const bookIdNum of sortedBookIds) {
        const line = aggregated.get(bookIdNum)!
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

        const ws = await lockOrInitWarehouseStock(
          queryRunner.manager,
          warehouse,
          book,
        )

        const qty = line.quantity
        const beforeStock = Number(ws.stock)

        if (beforeStock < qty) {
          throw this.exceptionsService.badRequestException({
            type: 'StockShortageException',
            message: `Không đủ tồn kho tại "${warehouse.name}": Sách "${book.title}" chỉ còn ${beforeStock} cuốn (yêu cầu xuất ${qty})`,
          })
        }

        const afterStock = beforeStock - qty
        ws.stock = afterStock
        await queryRunner.manager.save(WarehouseStock, ws)

        await syncBookTotalStock(queryRunner.manager, book)

        const movement = queryRunner.manager.create(StockMovement, {
          warehouseId: warehouse.id,
          warehouseName: warehouse.name,
          bookId: book.id,
          bookTitle: book.title,
          type: StockMovementTypeEnum.Export,
          quantity: -qty,
          beforeStock,
          afterStock,
          referenceCode: receiptCode,
          note: `Xuất từ [${warehouse.name}] — Lý do: ${dto.reason}`,
          createdBy: actorName,
          createdById: dto.createdById,
        })
        await queryRunner.manager.save(StockMovement, movement)

        items.push({
          bookId: book.id,
          title: book.title,
          quantity: qty,
          price: line.price || Number(book.sellingPrice),
        })
        totalItems += qty
      }

      const receipt = queryRunner.manager.create(ExportReceipt, {
        receiptCode,
        warehouseId: warehouse.id,
        warehouseName: warehouse.name,
        reason: dto.reason,
        exportDate: dto.exportDate ? new Date(dto.exportDate) : new Date(),
        totalItems,
        note: dto.note || '',
        items,
        createdBy: actorName,
        createdById: dto.createdById,
        idempotencyKey: dto.idempotencyKey,
        requestHash,
      })

      const savedReceipt = await queryRunner.manager.save(
        ExportReceipt,
        receipt,
      )
      await queryRunner.manager.save(
        ActivityLog,
        queryRunner.manager.create(ActivityLog, {
          actorId: dto.createdById,
          actorName,
          action: 'CREATE',
          resourceType: 'ExportReceipt',
          resourceId: String(savedReceipt.id),
          description: `Tạo phiếu xuất ${savedReceipt.receiptCode} tại ${warehouse.name}`,
          metadata: {
            warehouseId: warehouse.id,
            warehouseName: warehouse.name,
            totalItems,
            reason: dto.reason,
          },
        }),
      )
      await queryRunner.commitTransaction()

      await this.redisService.delPattern('books:*')

      return savedReceipt
    } catch (err) {
      await queryRunner.rollbackTransaction()
      throw err
    } finally {
      await queryRunner.release()
    }
  }
}
