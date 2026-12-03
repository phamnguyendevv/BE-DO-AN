import { Inject, Injectable } from '@nestjs/common'

import { resolveBookStatus } from '@use-cases/inventory/stock.helper'

import {
  IBookIdInput,
  IUpdateBookInput,
} from '@domain/entities/book.entity'
import { EXCEPTIONS, IException } from '@domain/exceptions/exceptions.interface'
import {
  BOOK_REPOSITORY,
  IBookRepositoryInterface,
} from '@domain/repositories/book.repository.interface'
import {
  IRedisCacheService,
  REDIS_SERVICE,
} from '@domain/services/redis.interface'

@Injectable()
export class UpdateBookUseCase {
  constructor(
    @Inject(BOOK_REPOSITORY)
    private readonly bookRepository: IBookRepositoryInterface,
    @Inject(EXCEPTIONS)
    private readonly exceptionsService: IException,
    @Inject(REDIS_SERVICE)
    private readonly redisService: IRedisCacheService,
  ) {}

  async execute(
    params: IBookIdInput,
    book: IUpdateBookInput,
  ): Promise<boolean> {
    const existing = await this.bookRepository.findBookById(params.id)
    if (!existing) {
      throw this.exceptionsService.notFoundException({
        type: 'BookNotFoundException',
        message: 'Book not found',
      })
    }

    // Do not allow bypassing StockMovement by mutating stock directly via Book update.
    // Total stock is always synchronized from per-warehouse stock operations.
    const { stock: _ignoredStock, ...rest } = book
    const minStock = rest.minStock ?? existing.minStock
    const normalized = {
      ...rest,
      status: resolveBookStatus(existing.stock, minStock),
    }

    const updated = await this.bookRepository.updateBook(params, normalized)
    if (updated) {
      await this.redisService.delPattern('books:*')
    }

    return updated
  }
}
