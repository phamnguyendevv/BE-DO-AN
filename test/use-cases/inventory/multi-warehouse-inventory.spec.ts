import { DataSource } from 'typeorm'

import { BalanceStockAuditUseCase } from '@use-cases/inventory/balance-stock-audit.use-case'
import { CreateExportReceiptUseCase } from '@use-cases/inventory/create-export-receipt.use-case'
import { CreateWarehouseTransferUseCase } from '@use-cases/inventory/create-warehouse-transfer.use-case'
import { CreateBookstoreOrderUseCase } from '@use-cases/orders/create-order.use-case'
import { UpdateBookstoreOrderStatusUseCase } from '@use-cases/orders/update-order-status.use-case'

import { BookStatusEnum, OrderStatusEnum } from '@domain/entities/order-enums.entity'
import { StockAuditStatusEnum } from '@domain/entities/stock-audit.entity'
import { StockMovementTypeEnum } from '@domain/entities/stock-movement.entity'

import { Book } from '@infrastructure/databases/postgresql/entities/book.entity'
import { BookstoreOrder } from '@infrastructure/databases/postgresql/entities/bookstore-order.entity'
import { Customer } from '@infrastructure/databases/postgresql/entities/customer.entity'
import { StockAudit } from '@infrastructure/databases/postgresql/entities/stock-audit.entity'
import { StockMovement } from '@infrastructure/databases/postgresql/entities/stock-movement.entity'
import { WarehouseStock } from '@infrastructure/databases/postgresql/entities/warehouse-stock.entity'
import { WarehouseTransfer } from '@infrastructure/databases/postgresql/entities/warehouse-transfer.entity'
import { Warehouse } from '@infrastructure/databases/postgresql/entities/warehouse.entity'

const exceptionsMock = {
  badRequestException: (err: { message: string }) => new Error(err.message),
  notFoundException: (err: { message: string }) => new Error(err.message),
}

describe('Multi-warehouse inventory & order flows', () => {
  it('transfers stock between warehouses, records TRANSFER_OUT/TRANSFER_IN with actor, and preserves total book stock', async () => {
    const wh1 = { id: 1, code: 'KHO-01', name: 'Kho 1', isDefault: true, isActive: true }
    const wh2 = { id: 2, code: 'KHO-02', name: 'Kho 2', isDefault: false, isActive: true }
    const book = { id: 10, title: 'Clean Code', stock: 12, minStock: 2, status: BookStatusEnum.InStock }
    const ws1 = { id: 1, warehouseId: 1, bookId: 10, stock: 10 }
    const ws2 = { id: 2, warehouseId: 2, bookId: 10, stock: 2 }
    const movements: Record<string, unknown>[] = []

    const manager = {
      query: jest.fn(),
      count: jest.fn().mockResolvedValue(2),
      createQueryBuilder: jest.fn(() => ({
        select: jest.fn().mockReturnThis(),
        getRawOne: jest.fn().mockResolvedValue({ maxId: 4 }),
      })),
      find: jest.fn(async (entity: unknown) => (entity === WarehouseStock ? [ws1, ws2] : [])),
      findOne: jest.fn(async (entity: unknown, opts?: { where?: Record<string, unknown> }) => {
        if (entity === WarehouseTransfer) return null
        if (entity === Warehouse) {
          return Number(opts?.where?.id) === 2 ? wh2 : wh1
        }
        if (entity === Book) return book
        if (entity === WarehouseStock) {
          return Number(opts?.where?.warehouseId) === 2 ? ws2 : ws1
        }
        return null
      }),
      create: jest.fn((_entity: unknown, val: Record<string, unknown>) => val),
      save: jest.fn(async (entity: unknown, val: Record<string, unknown>) => {
        if (entity === StockMovement) movements.push(val)
        if (entity === WarehouseTransfer) return { id: 5, ...val }
        return val
      }),
    }

    const queryRunner = {
      connect: jest.fn(),
      startTransaction: jest.fn(),
      query: jest.fn(),
      manager,
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
    }

    const useCase = new CreateWarehouseTransferUseCase(
      exceptionsMock as never,
      { delPattern: jest.fn() } as never,
      { createQueryRunner: jest.fn().mockReturnValue(queryRunner) } as unknown as DataSource,
    )

    const result = await useCase.execute({
      idempotencyKey: 'f82c1153-5a19-4c8d-b65a-111111111111',
      createdById: 9,
      createdBy: 'nhanvien_kho',
      fromWarehouseId: 1,
      toWarehouseId: 2,
      note: 'Bổ sung hàng chi nhánh 2',
      lines: [{ bookId: 10, quantity: 4 }],
    })

    expect(result.transferCode).toBe('TRF-3005')
    expect(result.createdBy).toBe('nhanvien_kho')
    expect(result.createdById).toBe(9)
    expect(ws1.stock).toBe(6)
    expect(ws2.stock).toBe(6)
    expect(book.stock).toBe(12)
    expect(movements).toHaveLength(2)
    expect(movements[0]).toMatchObject({
      warehouseId: 1,
      type: StockMovementTypeEnum.TransferOut,
      quantity: -4,
      beforeStock: 10,
      afterStock: 6,
      createdBy: 'nhanvien_kho',
      createdById: 9,
    })
    expect(movements[1]).toMatchObject({
      warehouseId: 2,
      type: StockMovementTypeEnum.TransferIn,
      quantity: 4,
      beforeStock: 2,
      afterStock: 6,
      createdBy: 'nhanvien_kho',
      createdById: 9,
    })
  })

  it('rejects export receipt linked to an order to prevent double stock deduction', async () => {
    const manager = {
      query: jest.fn(),
      findOne: jest.fn(async (entity: unknown) => {
        if (entity === BookstoreOrder) return { id: 15, orderCode: 'ORD-2025015' }
        return null
      }),
    }
    const queryRunner = {
      connect: jest.fn(),
      startTransaction: jest.fn(),
      query: jest.fn(),
      manager,
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
    }

    const useCase = new CreateExportReceiptUseCase(
      {} as never,
      {} as never,
      {} as never,
      exceptionsMock as never,
      { delPattern: jest.fn() } as never,
      { createQueryRunner: jest.fn().mockReturnValue(queryRunner) } as unknown as DataSource,
    )

    await expect(
      useCase.execute({
        idempotencyKey: 'a12c1153-5a19-4c8d-b65a-111111111111',
        createdById: 1,
        orderId: 15,
        reason: 'Xuất bán theo đơn',
        lines: [{ bookId: 10, quantity: 1 }],
      }),
    ).rejects.toThrow(/đã được trừ tồn kho tự động/)
    expect(queryRunner.rollbackTransaction).toHaveBeenCalled()
  })

  it('aggregates duplicate bookId items in order creation and rejects when selected warehouse lacks stock', async () => {
    const wh2 = { id: 2, code: 'KHO-02', name: 'Kho 2', isDefault: false, isActive: true }
    const book = { id: 10, title: 'Clean Code', stock: 20, minStock: 0 }
    const ws2 = { id: 2, warehouseId: 2, bookId: 10, stock: 5 }

    const manager = {
      count: jest.fn().mockResolvedValue(1),
      findOne: jest.fn(async (entity: unknown) => {
        if (entity === Warehouse) return wh2
        if (entity === Book) return book
        if (entity === WarehouseStock) return ws2
        return null
      }),
    }
    const queryRunner = {
      connect: jest.fn(),
      startTransaction: jest.fn(),
      manager,
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
    }

    const useCase = new CreateBookstoreOrderUseCase(
      {} as never,
      {} as never,
      exceptionsMock as never,
      { getValue: jest.fn(), setValue: jest.fn(), delPattern: jest.fn() } as never,
      { createQueryRunner: jest.fn().mockReturnValue(queryRunner) } as unknown as DataSource,
    )

    await expect(
      useCase.execute({
        customerName: 'Lan',
        customerPhone: '0901234567',
        customerAddress: 'HN',
        warehouseId: 2,
        items: [
          { bookId: 10, title: 'Clean Code', quantity: 3, price: 100000 },
          { bookId: 10, title: 'Clean Code', quantity: 4, price: 100000 },
        ],
      }),
    ).rejects.toThrow(/chỉ còn 5 cuốn/)
  })

  it('deducts from chosen warehouse on order create and restocks back to that same warehouse on cancel', async () => {
    const wh2 = { id: 2, code: 'KHO-02', name: 'Kho 2', isDefault: false, isActive: true }
    const book = { id: 10, title: 'Clean Code', stock: 15, minStock: 2, status: BookStatusEnum.InStock }
    const ws1 = { id: 1, warehouseId: 1, bookId: 10, stock: 10 }
    const ws2 = { id: 2, warehouseId: 2, bookId: 10, stock: 5 }
    const customer = { id: 1, name: 'Lan', phone: '0901234567', totalOrders: 0, totalSpent: 0 }
    let savedOrder: BookstoreOrder | undefined

    const manager = {
      query: jest.fn(),
      count: jest.fn().mockResolvedValue(2),
      createQueryBuilder: jest.fn(() => ({
        select: jest.fn().mockReturnThis(),
        getRawOne: jest.fn().mockResolvedValue({ maxId: 0 }),
      })),
      find: jest.fn(async (entity: unknown) => (entity === WarehouseStock ? [ws1, ws2] : [])),
      findOne: jest.fn(async (entity: unknown, opts?: { where?: Record<string, unknown> }) => {
        if (entity === Warehouse) return wh2
        if (entity === Book) return book
        if (entity === WarehouseStock) {
          return Number(opts?.where?.warehouseId) === 1 ? ws1 : ws2
        }
        if (entity === Customer) return customer
        if (entity === BookstoreOrder) return savedOrder ?? null
        return null
      }),
      create: jest.fn((_entity: unknown, val: Record<string, unknown>) => val),
      save: jest.fn(async (entity: unknown, val: Record<string, unknown>) => {
        if (entity === BookstoreOrder) {
          savedOrder = { id: 88, ...val } as unknown as BookstoreOrder
          return savedOrder
        }
        return val
      }),
    }
    const queryRunner = {
      connect: jest.fn(),
      startTransaction: jest.fn(),
      manager,
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
    }

    const dataSource = {
      createQueryRunner: jest.fn().mockReturnValue(queryRunner),
    } as unknown as DataSource

    const createOrder = new CreateBookstoreOrderUseCase(
      {} as never,
      {} as never,
      exceptionsMock as never,
      { getValue: jest.fn(), setValue: jest.fn(), delPattern: jest.fn() } as never,
      dataSource,
    )

    const order = await createOrder.execute({
      customerName: 'Lan',
      customerPhone: '0901234567',
      customerAddress: 'HN',
      warehouseId: 2,
      actor: 'staff01',
      actorId: 3,
      items: [{ bookId: 10, title: 'Clean Code', quantity: 3, price: 100000 }],
    })

    expect(order.warehouseId).toBe(2)
    expect(ws2.stock).toBe(2)
    expect(ws1.stock).toBe(10)
    expect(book.stock).toBe(12)

    const updateStatus = new UpdateBookstoreOrderStatusUseCase(
      {} as never,
      {} as never,
      exceptionsMock as never,
      { delPattern: jest.fn() } as never,
      dataSource,
    )

    await updateStatus.execute(88, OrderStatusEnum.Cancelled, {
      actor: 'staff01',
      actorId: 3,
    })

    expect(ws2.stock).toBe(5)
    expect(book.stock).toBe(15)
  })

  it('balances stock audit for a specific warehouse with signed StockMovement and respects minStock=0', async () => {
    const wh3 = { id: 3, code: 'KHO-03', name: 'Kho 3', isDefault: false, isActive: true }
    const book = { id: 10, title: 'Clean Code', stock: 10, minStock: 0, status: BookStatusEnum.InStock }
    const ws1 = { id: 1, warehouseId: 1, bookId: 10, stock: 5 }
    const ws3 = { id: 3, warehouseId: 3, bookId: 10, stock: 5 }
    const audit = {
      id: 7,
      auditCode: 'AUD-4001',
      warehouseId: 3,
      warehouseName: 'Kho 3',
      status: StockAuditStatusEnum.Draft,
      items: [{ bookId: 10, title: 'Clean Code', systemStock: 5, actualStock: 2, diffQuantity: -3 }],
    }
    const movements: Record<string, unknown>[] = []

    const manager = {
      count: jest.fn().mockResolvedValue(2),
      find: jest.fn(async (entity: unknown) => (entity === WarehouseStock ? [ws1, ws3] : [])),
      findOne: jest.fn(async (entity: unknown) => {
        if (entity === StockAudit) return audit
        if (entity === Warehouse) return wh3
        if (entity === Book) return book
        if (entity === WarehouseStock) return ws3
        return null
      }),
      create: jest.fn((_entity: unknown, val: Record<string, unknown>) => val),
      save: jest.fn(async (entity: unknown, val: Record<string, unknown>) => {
        if (entity === StockMovement) movements.push(val)
        return val
      }),
    }
    const queryRunner = {
      connect: jest.fn(),
      startTransaction: jest.fn(),
      manager,
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
    }

    const useCase = new BalanceStockAuditUseCase(
      { createQueryRunner: jest.fn().mockReturnValue(queryRunner) } as unknown as DataSource,
      exceptionsMock as never,
      { delPattern: jest.fn() } as never,
    )

    const balanced = await useCase.execute(7, 'auditor01', 12)

    expect(balanced.status).toBe(StockAuditStatusEnum.Balanced)
    expect(ws3.stock).toBe(2)
    expect(book.stock).toBe(7)
    expect(book.status).toBe(BookStatusEnum.InStock) // minStock=0 -> NOT forced to LOW_STOCK
    expect(movements[0]).toMatchObject({
      warehouseId: 3,
      type: StockMovementTypeEnum.Adjust,
      quantity: -3,
      beforeStock: 5,
      afterStock: 2,
      createdBy: 'auditor01',
      createdById: 12,
    })
  })
})
