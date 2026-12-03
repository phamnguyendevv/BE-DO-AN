import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'

import { In, Repository } from 'typeorm'

import { BookEntity } from '@domain/entities/book.entity'
import { IPaginationParams } from '@domain/entities/search.entity'
import { WarehouseStockSummaryItem } from '@domain/entities/warehouse.entity'
import {
  IBookRepositoryInterface,
  ISearchBooksParams,
} from '@domain/repositories/book.repository.interface'

import { Book } from '../entities/book.entity'
import { WarehouseStock } from '../entities/warehouse-stock.entity'
import { Warehouse } from '../entities/warehouse.entity'

const DEFAULT_SELECT_FIELDS: (keyof Book)[] = [
  'id',
  'title',
  'author',
  'publisher',
  'isbn',
  'category',
  'categoryId',
  'purchasePrice',
  'sellingPrice',
  'stock',
  'minStock',
  'status',
  'createdAt',
  'updatedAt',
]

@Injectable()
export class BookRepository implements IBookRepositoryInterface {
  constructor(
    @InjectRepository(Book)
    private readonly bookRepository: Repository<Book>,
  ) {}

  async findBooks({
    search,
    size,
    page,
    category,
    categoryId,
    status,
    minPrice,
    maxPrice,
    startDate,
    endDate,
    sortBy,
    sortOrder,
  }: ISearchBooksParams): Promise<{
    data: BookEntity[]
    pagination: IPaginationParams
  }> {
    const limit = size || 100
    const currentPage = page || 1

    // Determine sort column — whitelist to prevent SQL injection
    const ALLOWED_SORT_FIELDS: Record<string, string> = {
      createdAt: 'book.createdAt',
      updatedAt: 'book.updatedAt',
      title: 'book.title',
      sellingPrice: 'book.sellingPrice',
      purchasePrice: 'book.purchasePrice',
      stock: 'book.stock',
    }
    const sortCol = ALLOWED_SORT_FIELDS[sortBy ?? ''] ?? 'book.createdAt'
    const sortDir: 'ASC' | 'DESC' = sortOrder === 'ASC' ? 'ASC' : 'DESC'

    const query = this.bookRepository
      .createQueryBuilder('book')
      .take(limit)
      .skip((currentPage - 1) * limit)
      .orderBy(sortCol, sortDir)

    if (search) {
      query.andWhere(
        '(book.title ILIKE :search OR book.author ILIKE :search OR book.isbn ILIKE :search)',
        { search: `%${search}%` },
      )
    }

    if (category) {
      query.andWhere('book.category = :category', { category })
    }

    if (categoryId) {
      query.andWhere('book.categoryId = :categoryId', { categoryId })
    }

    if (status) {
      query.andWhere('book.status = :status', { status })
    }

    if (minPrice !== undefined) {
      query.andWhere('book.sellingPrice >= :minPrice', { minPrice })
    }

    if (maxPrice !== undefined) {
      query.andWhere('book.sellingPrice <= :maxPrice', { maxPrice })
    }

    if (startDate) {
      query.andWhere('book.createdAt >= :startDate', {
        startDate: new Date(startDate),
      })
    }

    if (endDate) {
      const end = new Date(endDate)
      if (typeof endDate === 'string' && endDate.length <= 10) {
        end.setHours(23, 59, 59, 999)
      }
      query.andWhere('book.createdAt <= :endDate', { endDate: end })
    }

    const [data, total] = await query.getManyAndCount()
    const enriched = await this.attachWarehouseStocks(data)

    return {
      data: enriched,
      pagination: {
        total,
        page: currentPage,
        size: limit,
      },
    }
  }

  async createBook(book: Partial<BookEntity>): Promise<BookEntity> {
    const newBook = this.bookRepository.create(book)
    return await this.bookRepository.save(newBook)
  }

  async updateBook(
    params: { id: number },
    book: Partial<BookEntity>,
  ): Promise<boolean> {
    const result = await this.bookRepository.update({ id: params.id }, book)
    return result.affected !== 0
  }

  async deleteBook(params: { id: number }): Promise<boolean> {
    const result = await this.bookRepository.delete({ id: params.id })
    return result.affected !== 0
  }

  async findBookById(id: number): Promise<BookEntity | null> {
    const book = await this.bookRepository.findOne({
      where: { id },
      select: DEFAULT_SELECT_FIELDS,
    })

    if (!book) return null
    const [enriched] = await this.attachWarehouseStocks([book])
    return enriched ?? book
  }

  private async attachWarehouseStocks(books: Book[]): Promise<BookEntity[]> {
    if (books.length === 0) return []
    const bookIds = books.map((b) => Number(b.id))
    const warehouses = await this.bookRepository.manager
      .getRepository(Warehouse)
      .find({ order: { isDefault: 'DESC', id: 'ASC' } })

    if (warehouses.length === 0) {
      return books
    }

    const stocks = await this.bookRepository.manager
      .getRepository(WarehouseStock)
      .find({
        where: { bookId: In(bookIds) },
      })

    const stockMap = new Map<string, number>()
    for (const ws of stocks) {
      stockMap.set(`${Number(ws.bookId)}:${Number(ws.warehouseId)}`, Number(ws.stock))
    }

    return books.map((b) => {
      const bId = Number(b.id)
      const warehouseStocks: WarehouseStockSummaryItem[] = warehouses.map((wh) => {
        const key = `${bId}:${Number(wh.id)}`
        const hasEntry = stockMap.has(key)
        const stock = hasEntry
          ? (stockMap.get(key) ?? 0)
          : wh.isDefault
            ? Number(b.stock || 0)
            : 0
        return {
          warehouseId: Number(wh.id),
          warehouseCode: wh.code,
          warehouseName: wh.name,
          isDefault: Boolean(wh.isDefault),
          stock,
        }
      })
      return {
        ...b,
        warehouseStocks,
      }
    })
  }
}
