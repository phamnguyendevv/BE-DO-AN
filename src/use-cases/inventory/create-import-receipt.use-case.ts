import { Inject, Injectable } from '@nestjs/common'

import { DataSource } from 'typeorm'

import {
  CreateImportReceiptInput,
  ImportReceiptEntity,
  ImportReceiptItem,
} from '@domain/entities/import-receipt.entity'
import { StockMovementTypeEnum } from '@domain/entities/stock-movement.entity'
import { EXCEPTIONS, IException } from '@domain/exceptions/exceptions.interface'
import {
  BOOK_REPOSITORY,
  IBookRepositoryInterface,
} from '@domain/repositories/book.repository.interface'
import {
  IImportReceiptRepositoryInterface,
  IMPORT_RECEIPT_REPOSITORY,
} from '@domain/repositories/import-receipt.repository.interface'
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
import { ImportReceipt } from '@infrastructure/databases/postgresql/entities/import-receipt.entity'
import { StockMovement } from '@infrastructure/databases/postgresql/entities/stock-movement.entity'
import { Supplier } from '@infrastructure/databases/postgresql/entities/supplier.entity'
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
export class CreateImportReceiptUseCase {
  constructor(
    @Inject(IMPORT_RECEIPT_REPOSITORY)
    private readonly importReceiptRepository: IImportReceiptRepositoryInterface,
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

  async execute(dto: CreateImportReceiptInput): Promise<ImportReceiptEntity> {
    if (!dto.supplierName || dto.supplierName.trim().length === 0) {
      throw this.exceptionsService.badRequestException({
        type: 'InventoryValidationException',
        message: 'Vui lòng chọn hoặc nhập tên nhà cung cấp',
      })
    }

    if (!dto.lines || dto.lines.length === 0) {
      throw this.exceptionsService.badRequestException({
        type: 'InventoryValidationException',
        message: 'Phiếu nhập phải có ít nhất 1 sản phẩm',
      })
    }

    for (const line of dto.lines) {
      if (!line.quantity || line.quantity <= 0) {
        throw this.exceptionsService.badRequestException({
          type: 'InventoryValidationException',
          message: 'Số lượng nhập phải lớn hơn 0',
        })
      }
      if (line.price < 0) {
        throw this.exceptionsService.badRequestException({
          type: 'InventoryValidationException',
          message: 'Giá nhập không thể âm',
        })
      }
    }

    const queryRunner = this.dataSource.createQueryRunner()
    await queryRunner.connect()
    await queryRunner.startTransaction()

    try {
      await queryRunner.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `import:${dto.createdById}:${dto.idempotencyKey}`,
      ])
      const requestHash = hashRequest({
        warehouseId: dto.warehouseId ?? null,
        supplierId: dto.supplierId ?? null,
        supplierName: dto.supplierName,
        importDate: dto.importDate ?? null,
        note: dto.note ?? null,
        lines: dto.lines,
      })
      const existingReceipt = await queryRunner.manager.findOne(ImportReceipt, {
        where: {
          createdById: dto.createdById,
          idempotencyKey: dto.idempotencyKey,
        },
      })
      if (existingReceipt) {
        if (existingReceipt.requestHash !== requestHash) {
          throw this.exceptionsService.badRequestException({
            type: 'IdempotencyKeyConflictException',
            message: 'Mã yêu cầu đã được sử dụng cho nội dung phiếu nhập khác',
          })
        }
        await queryRunner.commitTransaction()
        return existingReceipt
      }

      if (dto.supplierId !== undefined && dto.supplierId !== null) {
        const supplier = await queryRunner.manager.findOne(Supplier, {
          where: { id: dto.supplierId, isDeleted: false },
        })
        if (!supplier) {
          throw this.exceptionsService.notFoundException({
            type: 'SupplierNotFoundException',
            message: `Không tìm thấy nhà cung cấp với ID: ${dto.supplierId}`,
          })
        }
      }

      const warehouse = await resolveWarehouse(
        queryRunner.manager,
        this.exceptionsService,
        dto.warehouseId,
      )

      const receiptCode = await generateNextCode(
        queryRunner.manager,
        ImportReceipt,
        'IMP',
        1000,
      )

      const actorName = dto.createdBy || 'Admin'
      const items: ImportReceiptItem[] = []
      let totalItems = 0
      let totalValue = 0

      const sortedLines = [...dto.lines].sort(
        (a, b) =>
          parseBookId(a.bookId, this.exceptionsService) -
          parseBookId(b.bookId, this.exceptionsService),
      )

      for (const line of sortedLines) {
        const bookIdNum = parseBookId(line.bookId, this.exceptionsService)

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

        const qty = Number(line.quantity)
        const price =
          line.price !== undefined && line.price !== null
            ? Number(line.price)
            : Number(book.purchasePrice)
        const beforeStock = Number(ws.stock)
        const afterStock = beforeStock + qty

        ws.stock = afterStock
        await queryRunner.manager.save(WarehouseStock, ws)

        if (price > 0) {
          book.purchasePrice = price
        }
        await syncBookTotalStock(queryRunner.manager, book)

        const movement = queryRunner.manager.create(StockMovement, {
          warehouseId: warehouse.id,
          warehouseName: warehouse.name,
          bookId: book.id,
          bookTitle: book.title,
          type: StockMovementTypeEnum.Import,
          quantity: qty,
          beforeStock,
          afterStock,
          referenceCode: receiptCode,
          note: `Nhập vào [${warehouse.name}] từ NCC: ${dto.supplierName}`,
          createdBy: actorName,
          createdById: dto.createdById,
        })
        await queryRunner.manager.save(StockMovement, movement)

        items.push({
          bookId: book.id,
          title: book.title,
          quantity: qty,
          price,
        })
        totalItems += qty
        totalValue += qty * price
      }

      const receipt = queryRunner.manager.create(ImportReceipt, {
        receiptCode,
        warehouseId: warehouse.id,
        warehouseName: warehouse.name,
        supplierId: dto.supplierId,
        supplierName: dto.supplierName,
        importDate: dto.importDate ? new Date(dto.importDate) : new Date(),
        totalItems,
        totalValue,
        note: dto.note || '',
        items,
        createdBy: actorName,
        createdById: dto.createdById,
        idempotencyKey: dto.idempotencyKey,
        requestHash,
      })

      const savedReceipt = await queryRunner.manager.save(
        ImportReceipt,
        receipt,
      )
      await queryRunner.manager.save(
        ActivityLog,
        queryRunner.manager.create(ActivityLog, {
          actorId: dto.createdById,
          actorName,
          action: 'CREATE',
          resourceType: 'ImportReceipt',
          resourceId: String(savedReceipt.id),
          description: `Tạo phiếu nhập ${savedReceipt.receiptCode} vào ${warehouse.name}`,
          metadata: {
            warehouseId: warehouse.id,
            warehouseName: warehouse.name,
            totalItems,
            totalValue,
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
