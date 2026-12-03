import { DataSource } from 'typeorm'

import { GetWarehousesUseCase } from '@use-cases/inventory/get-warehouses.use-case'

import { Warehouse } from '@infrastructure/databases/postgresql/entities/warehouse.entity'

const exceptionsMock = {
  badRequestException: (err: { message: string }) => new Error(err.message),
  notFoundException: (err: { message: string }) => new Error(err.message),
}

describe('Warehouse CRUD (GetWarehousesUseCase)', () => {
  it('creates a new warehouse, uppercases code, initializes warehouse_stocks, and invalidates books cache', async () => {
    const queryRunner = {
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
      query: jest.fn(),
      manager: {
        findOne: jest.fn().mockResolvedValue(null),
        createQueryBuilder: jest.fn(() => ({
          update: jest.fn().mockReturnThis(),
          set: jest.fn().mockReturnThis(),
          execute: jest.fn(),
        })),
        create: jest.fn(
          (_entity: unknown, val: Record<string, unknown>) => val,
        ),
        save: jest.fn(async (entity: unknown, val: Record<string, unknown>) => {
          if (entity === Warehouse) return { id: 4, ...val }
          return val
        }),
      },
    }
    const redis = { delPattern: jest.fn() }
    const useCase = new GetWarehousesUseCase(
      {} as never,
      exceptionsMock as never,
      redis as never,
      {
        createQueryRunner: jest.fn().mockReturnValue(queryRunner),
      } as unknown as DataSource,
    )

    const created = await useCase.create({
      code: ' kho-04 ',
      name: 'Kho Chi Nhánh 4',
      address: 'Đà Nẵng',
    })

    expect(created.code).toBe('KHO-04')
    expect(created.name).toBe('Kho Chi Nhánh 4')
    expect(queryRunner.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO "warehouse_stocks"'),
      [4],
    )
    expect(redis.delPattern).toHaveBeenCalledWith('books:*')
  })

  it('rejects deleting default warehouse or warehouse with stock > 0', async () => {
    const defaultWh = {
      id: 1,
      code: 'KHO-01',
      name: 'Kho 1',
      isDefault: true,
      isActive: true,
    }
    const stockedWh = {
      id: 2,
      code: 'KHO-02',
      name: 'Kho 2',
      isDefault: false,
      isActive: true,
    }

    const makeRunner = (wh: Record<string, unknown>, totalStock: number) => ({
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
      manager: {
        findOne: jest.fn().mockResolvedValue(wh),
        createQueryBuilder: jest.fn(() => ({
          where: jest.fn().mockReturnThis(),
          select: jest.fn().mockReturnThis(),
          getRawOne: jest.fn().mockResolvedValue({ totalStock }),
        })),
      },
    })

    const dsDefault = {
      createQueryRunner: jest.fn().mockReturnValue(makeRunner(defaultWh, 0)),
    } as unknown as DataSource
    const ucDefault = new GetWarehousesUseCase(
      {} as never,
      exceptionsMock as never,
      { delPattern: jest.fn() } as never,
      dsDefault,
    )
    await expect(ucDefault.delete(1)).rejects.toThrow(/kho mặc định/i)

    const dsStocked = {
      createQueryRunner: jest.fn().mockReturnValue(makeRunner(stockedWh, 12)),
    } as unknown as DataSource
    const ucStocked = new GetWarehousesUseCase(
      {} as never,
      exceptionsMock as never,
      { delPattern: jest.fn() } as never,
      dsStocked,
    )
    await expect(ucStocked.delete(2)).rejects.toThrow(/12 cuốn tồn kho/)
  })

  it('soft-deactivates a zero-stock warehouse with history, and hard-deletes a clean warehouse', async () => {
    const whWithHistory = {
      id: 2,
      code: 'KHO-02',
      name: 'Kho 2',
      isDefault: false,
      isActive: true,
    }
    const whClean = {
      id: 4,
      code: 'KHO-04',
      name: 'Kho 4',
      isDefault: false,
      isActive: true,
    }

    const makeRunner = (
      wh: Record<string, unknown>,
      movementCount: number,
    ) => ({
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
      manager: {
        findOne: jest.fn().mockResolvedValue(wh),
        count: jest.fn(async (entity: { name?: string }) =>
          entity?.name === 'StockMovement' ? movementCount : 0,
        ),
        createQueryBuilder: jest.fn(() => ({
          where: jest.fn().mockReturnThis(),
          select: jest.fn().mockReturnThis(),
          getRawOne: jest.fn().mockResolvedValue({ totalStock: 0 }),
          getCount: jest.fn().mockResolvedValue(0),
        })),
        create: jest.fn(
          (_entity: unknown, val: Record<string, unknown>) => val,
        ),
        save: jest.fn(
          async (_entity: unknown, val: Record<string, unknown>) => val,
        ),
        delete: jest.fn().mockResolvedValue({ affected: 1 }),
      },
    })

    const runnerHistory = makeRunner(whWithHistory, 3)
    const ucHistory = new GetWarehousesUseCase(
      {} as never,
      exceptionsMock as never,
      { delPattern: jest.fn() } as never,
      {
        createQueryRunner: jest.fn().mockReturnValue(runnerHistory),
      } as unknown as DataSource,
    )
    const resHistory = await ucHistory.delete(2)
    expect(resHistory).toMatchObject({ deleted: false, deactivated: true })
    expect(whWithHistory.isActive).toBe(false)

    const runnerClean = makeRunner(whClean, 0)
    const ucClean = new GetWarehousesUseCase(
      {} as never,
      exceptionsMock as never,
      { delPattern: jest.fn() } as never,
      {
        createQueryRunner: jest.fn().mockReturnValue(runnerClean),
      } as unknown as DataSource,
    )
    const resClean = await ucClean.delete(4)
    expect(resClean).toMatchObject({ deleted: true, deactivated: false })
    expect(runnerClean.manager.delete).toHaveBeenCalledTimes(2)
  })

  it('rejects deactivating a warehouse via update when it still has stock > 0, and allows deactivation at 0 stock', async () => {
    const stockedWh = {
      id: 2,
      code: 'KHO-02',
      name: 'Kho 2',
      isDefault: false,
      isActive: true,
    }
    const emptyWh = {
      id: 3,
      code: 'KHO-03',
      name: 'Kho 3',
      isDefault: false,
      isActive: true,
    }

    const makeRunner = (wh: Record<string, unknown>, totalStock: number) => ({
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
      manager: {
        findOne: jest.fn().mockResolvedValue(wh),
        createQueryBuilder: jest.fn(() => ({
          where: jest.fn().mockReturnThis(),
          select: jest.fn().mockReturnThis(),
          getRawOne: jest.fn().mockResolvedValue({ totalStock }),
        })),
        create: jest.fn(
          (_entity: unknown, val: Record<string, unknown>) => val,
        ),
        save: jest.fn(
          async (_entity: unknown, val: Record<string, unknown>) => val,
        ),
      },
    })

    const ucStocked = new GetWarehousesUseCase(
      {} as never,
      exceptionsMock as never,
      { delPattern: jest.fn() } as never,
      {
        createQueryRunner: jest.fn().mockReturnValue(makeRunner(stockedWh, 18)),
      } as unknown as DataSource,
    )
    await expect(ucStocked.update(2, { isActive: false })).rejects.toThrow(
      /18 cuốn tồn kho/,
    )
    expect(stockedWh.isActive).toBe(true)

    const ucEmpty = new GetWarehousesUseCase(
      {} as never,
      exceptionsMock as never,
      { delPattern: jest.fn() } as never,
      {
        createQueryRunner: jest.fn().mockReturnValue(makeRunner(emptyWh, 0)),
      } as unknown as DataSource,
    )
    const updated = await ucEmpty.update(3, { isActive: false })
    expect(updated.isActive).toBe(false)
  })
})
