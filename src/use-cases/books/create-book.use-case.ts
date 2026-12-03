import { Inject, Injectable, Optional } from '@nestjs/common'

import { DataSource } from 'typeorm'

import {
  resolveBookStatus,
  resolveWarehouse,
} from '@use-cases/inventory/stock.helper'

import { BookEntity, ICreateBookInput } from '@domain/entities/book.entity'
import { StockMovementTypeEnum } from '@domain/entities/stock-movement.entity'
import { EXCEPTIONS, IException } from '@domain/exceptions/exceptions.interface'
import {
  BOOK_REPOSITORY,
  IBookRepositoryInterface,
} from '@domain/repositories/book.repository.interface'
import {
  IRedisCacheService,
  REDIS_SERVICE,
} from '@domain/services/redis.interface'

import { Book } from '@infrastructure/databases/postgresql/entities/book.entity'
import { StockMovement } from '@infrastructure/databases/postgresql/entities/stock-movement.entity'
import { WarehouseStock } from '@infrastructure/databases/postgresql/entities/warehouse-stock.entity'
import { Warehouse } from '@infrastructure/databases/postgresql/entities/warehouse.entity'

@Injectable()
export class CreateBookUseCase {
  constructor(
    @Inject(BOOK_REPOSITORY)
    private readonly bookRepository: IBookRepositoryInterface,
    @Inject(EXCEPTIONS)
    private readonly exceptionsService: IException,
    @Inject(REDIS_SERVICE)
    private readonly redisService: IRedisCacheService,
    @Optional()
    private readonly dataSource?: DataSource,
  ) {}

  async execute(book: ICreateBookInput): Promise<BookEntity> {
    if (!book.title || !book.author) {
      throw this.exceptionsService.badRequestException({
        type: 'BookValidationException',
        message: 'Title and author are required',
      })
    }

    const initialStock = Math.max(0, Number(book.stock ?? 0))
    const minStock = Math.max(0, Number(book.minStock ?? 0))
    const status = resolveBookStatus(initialStock, minStock)

    if (!this.dataSource) {
      const created = await this.bookRepository.createBook({
        ...book,
        stock: initialStock,
        minStock,
        status,
      })
      await this.redisService.delPattern('books:*')
      return created
    }

    const queryRunner = this.dataSource.createQueryRunner()
    await queryRunner.connect()
    await queryRunner.startTransaction()

    try {
      const { warehouseId, ...bookFields } = book
      const targetWarehouse = await resolveWarehouse(
        queryRunner.manager,
        this.exceptionsService,
        warehouseId,
      )

      const newBook = queryRunner.manager.create(Book, {
        ...bookFields,
        stock: initialStock,
        minStock,
        status,
      })
      const savedBook = await queryRunner.manager.save(Book, newBook)

      const allWarehouses = await queryRunner.manager.find(Warehouse, {
        order: { isDefault: 'DESC', id: 'ASC' },
      })

      for (const wh of allWarehouses) {
        const isTarget = Number(wh.id) === Number(targetWarehouse.id)
        const ws = queryRunner.manager.create(WarehouseStock, {
          warehouseId: wh.id,
          bookId: savedBook.id,
          stock: isTarget ? initialStock : 0,
        })
        await queryRunner.manager.save(WarehouseStock, ws)
      }

      if (initialStock > 0) {
        const movement = queryRunner.manager.create(StockMovement, {
          warehouseId: targetWarehouse.id,
          warehouseName: targetWarehouse.name,
          bookId: savedBook.id,
          bookTitle: savedBook.title,
          type: StockMovementTypeEnum.Import,
          quantity: initialStock,
          beforeStock: 0,
          afterStock: initialStock,
          referenceCode: `INIT-${savedBook.id}`,
          note: `Khởi tạo tồn kho ban đầu tại [${targetWarehouse.name}]`,
          createdBy: 'Admin',
        })
        await queryRunner.manager.save(StockMovement, movement)
      }

      await queryRunner.commitTransaction()
      await this.redisService.delPattern('books:*')

      return (
        (await this.bookRepository.findBookById(savedBook.id)) ?? savedBook
      )
    } catch (err) {
      await queryRunner.rollbackTransaction()
      throw err
    } finally {
      await queryRunner.release()
    }
  }
}
