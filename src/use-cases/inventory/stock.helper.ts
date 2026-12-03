import { EntityManager, EntityTarget, ObjectLiteral } from 'typeorm'

import { BookStatusEnum } from '@domain/entities/order-enums.entity'
import { IException } from '@domain/exceptions/exceptions.interface'

import { Book } from '@infrastructure/databases/postgresql/entities/book.entity'
import { WarehouseStock } from '@infrastructure/databases/postgresql/entities/warehouse-stock.entity'
import { Warehouse } from '@infrastructure/databases/postgresql/entities/warehouse.entity'

export function resolveBookStatus(
  stock: number,
  minStock: number,
): BookStatusEnum {
  if (stock <= 0) return BookStatusEnum.OutOfStock
  if (stock <= Math.max(0, Number(minStock) || 0)) {
    return BookStatusEnum.LowStock
  }
  return BookStatusEnum.InStock
}

export function parseBookId(
  rawBookId: number | string,
  exceptionsService: IException,
): number {
  const bookIdNum =
    typeof rawBookId === 'number' ? rawBookId : parseInt(String(rawBookId), 10)
  if (isNaN(bookIdNum) || bookIdNum <= 0) {
    throw exceptionsService.badRequestException({
      type: 'InventoryValidationException',
      message: `Mã sách không hợp lệ: ${rawBookId}`,
    })
  }
  return bookIdNum
}

export async function resolveWarehouse(
  manager: EntityManager,
  exceptionsService: IException,
  warehouseId?: number,
  options?: { allowInactive?: boolean },
): Promise<Warehouse> {
  if (warehouseId !== undefined && warehouseId !== null) {
    const wh = await manager.findOne(Warehouse, {
      where: { id: warehouseId },
    })
    if (!wh) {
      throw exceptionsService.notFoundException({
        type: 'WarehouseNotFoundException',
        message: `Không tìm thấy kho với ID: ${warehouseId}`,
      })
    }
    if (!wh.isActive && !options?.allowInactive) {
      throw exceptionsService.badRequestException({
        type: 'WarehouseInactiveException',
        message: `Kho "${wh.name}" hiện đang tạm ngưng hoạt động`,
      })
    }
    return wh
  }

  const defaultWh = await manager.findOne(Warehouse, {
    where: { isDefault: true, isActive: true },
    order: { id: 'ASC' },
  })
  if (defaultWh) return defaultWh

  const fallback = await manager.findOne(Warehouse, {
    where: { isActive: true },
    order: { id: 'ASC' },
  })
  if (!fallback) {
    throw exceptionsService.notFoundException({
      type: 'WarehouseNotFoundException',
      message: 'Hệ thống chưa có kho hàng nào đang hoạt động',
    })
  }
  return fallback
}

export async function lockOrInitWarehouseStock(
  manager: EntityManager,
  warehouse: Warehouse,
  book: Book,
): Promise<WarehouseStock> {
  let ws = await manager.findOne(WarehouseStock, {
    where: { warehouseId: warehouse.id, bookId: book.id },
    lock: { mode: 'pessimistic_write' },
  })

  if (!ws) {
    const anyExistingCount = await manager.count(WarehouseStock, {
      where: { bookId: book.id },
    })
    const initialStock =
      anyExistingCount === 0 && warehouse.isDefault
        ? Math.max(0, Number(book.stock || 0))
        : 0

    ws = manager.create(WarehouseStock, {
      warehouseId: warehouse.id,
      bookId: book.id,
      stock: initialStock,
    })
    ws = await manager.save(WarehouseStock, ws)
  }

  return ws
}

export async function syncBookTotalStock(
  manager: EntityManager,
  book: Book,
): Promise<number> {
  const rows = await manager.find(WarehouseStock, {
    where: { bookId: book.id },
  })
  const totalStock = rows.reduce(
    (sum, row) => sum + Math.max(0, Number(row.stock || 0)),
    0,
  )
  book.stock = totalStock
  book.status = resolveBookStatus(totalStock, book.minStock)
  await manager.save(Book, book)
  return totalStock
}

export async function generateNextCode<T extends ObjectLiteral>(
  manager: EntityManager,
  entity: EntityTarget<T>,
  prefix: string,
  baseOffset: number,
): Promise<string> {
  await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
    `seq:${prefix}`,
  ])
  const raw = await manager
    .createQueryBuilder(entity, 'e')
    .select('COALESCE(MAX(e.id), 0)', 'maxId')
    .getRawOne<{ maxId: string | number }>()
  const nextSeq = Number(raw?.maxId || 0) + 1
  return `${prefix}-${baseOffset + nextSeq}`
}
