import { Inject, Injectable } from '@nestjs/common'

import { DataSource, EntityManager } from 'typeorm'

import {
  CreateWarehouseInput,
  UpdateWarehouseInput,
  WarehouseEntity,
} from '@domain/entities/warehouse.entity'
import { EXCEPTIONS, IException } from '@domain/exceptions/exceptions.interface'
import {
  IWarehouseRepositoryInterface,
  WAREHOUSE_REPOSITORY,
  WarehouseWithStats,
} from '@domain/repositories/warehouse.repository.interface'
import {
  IRedisCacheService,
  REDIS_SERVICE,
} from '@domain/services/redis.interface'

import { ActivityLog } from '@infrastructure/databases/postgresql/entities/activity-log.entity'
import { BookstoreOrder } from '@infrastructure/databases/postgresql/entities/bookstore-order.entity'
import { ExportReceipt } from '@infrastructure/databases/postgresql/entities/export-receipt.entity'
import { ImportReceipt } from '@infrastructure/databases/postgresql/entities/import-receipt.entity'
import { StockAudit } from '@infrastructure/databases/postgresql/entities/stock-audit.entity'
import { StockMovement } from '@infrastructure/databases/postgresql/entities/stock-movement.entity'
import { WarehouseStock } from '@infrastructure/databases/postgresql/entities/warehouse-stock.entity'
import { WarehouseTransfer } from '@infrastructure/databases/postgresql/entities/warehouse-transfer.entity'
import { Warehouse } from '@infrastructure/databases/postgresql/entities/warehouse.entity'

export interface DeleteWarehouseResult {
  deleted: boolean
  deactivated: boolean
  message: string
}

@Injectable()
export class GetWarehousesUseCase {
  constructor(
    @Inject(WAREHOUSE_REPOSITORY)
    private readonly warehouseRepository: IWarehouseRepositoryInterface,
    @Inject(EXCEPTIONS)
    private readonly exceptionsService: IException,
    @Inject(REDIS_SERVICE)
    private readonly redisService: IRedisCacheService,
    private readonly dataSource: DataSource,
  ) {}

  private async getWarehouseTotalStock(
    manager: EntityManager,
    warehouseId: number,
  ): Promise<number> {
    const stockSumRaw = await manager
      .createQueryBuilder(WarehouseStock, 'ws')
      .where('ws.warehouseId = :id', { id: warehouseId })
      .select('COALESCE(SUM(ws.stock), 0)', 'totalStock')
      .getRawOne<{ totalStock: string | number }>()

    return Number(stockSumRaw?.totalStock || 0)
  }

  async execute(): Promise<WarehouseWithStats[]> {
    return await this.warehouseRepository.findAllWithStats()
  }

  async create(
    payload: CreateWarehouseInput,
    actor?: { id?: number; name?: string },
  ): Promise<WarehouseEntity> {
    const code = payload.code?.trim().toUpperCase()
    const name = payload.name?.trim()

    if (!code || !name) {
      throw this.exceptionsService.badRequestException({
        type: 'WarehouseValidationException',
        message: 'Mã kho và tên kho là bắt buộc',
      })
    }

    const queryRunner = this.dataSource.createQueryRunner()
    await queryRunner.connect()
    await queryRunner.startTransaction()

    try {
      const duplicate = await queryRunner.manager.findOne(Warehouse, {
        where: { code },
      })
      if (duplicate) {
        throw this.exceptionsService.badRequestException({
          type: 'WarehouseCodeExistsException',
          message: `Mã kho "${code}" đã tồn tại`,
        })
      }

      const isDefault = Boolean(payload.isDefault)
      const isActive = isDefault ? true : (payload.isActive ?? true)

      if (isDefault) {
        await queryRunner.manager
          .createQueryBuilder()
          .update(Warehouse)
          .set({ isDefault: false })
          .execute()
      }

      const created = queryRunner.manager.create(Warehouse, {
        code,
        name,
        address: payload.address?.trim() || undefined,
        isDefault,
        isActive,
      })
      const saved = await queryRunner.manager.save(Warehouse, created)

      await queryRunner.query(
        `INSERT INTO "warehouse_stocks" ("warehouse_id", "book_id", "stock")
         SELECT $1, b."id", 0
         FROM "books" b
         ON CONFLICT ("warehouse_id", "book_id") DO NOTHING`,
        [saved.id],
      )

      await queryRunner.manager.save(
        ActivityLog,
        queryRunner.manager.create(ActivityLog, {
          actorId: actor?.id,
          actorName: actor?.name || 'Admin',
          action: 'CREATE',
          resourceType: 'Warehouse',
          resourceId: String(saved.id),
          description: `Tạo kho mới ${saved.code} — ${saved.name}`,
          metadata: { code: saved.code, name: saved.name, isDefault },
        }),
      )

      await queryRunner.commitTransaction()
      await this.redisService.delPattern('books:*')
      return saved
    } catch (error) {
      await queryRunner.rollbackTransaction()
      throw error
    } finally {
      await queryRunner.release()
    }
  }

  async update(
    id: number,
    payload: UpdateWarehouseInput,
    actor?: { id?: number; name?: string },
  ): Promise<WarehouseEntity> {
    const queryRunner = this.dataSource.createQueryRunner()
    await queryRunner.connect()
    await queryRunner.startTransaction()

    try {
      const existing = await queryRunner.manager.findOne(Warehouse, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      })
      if (!existing) {
        throw this.exceptionsService.notFoundException({
          type: 'WarehouseNotFoundException',
          message: `Không tìm thấy kho với ID: ${id}`,
        })
      }

      if (existing.isDefault && payload.isActive === false) {
        throw this.exceptionsService.badRequestException({
          type: 'WarehouseValidationException',
          message: 'Không thể ngưng hoạt động kho mặc định',
        })
      }

      if (existing.isActive && payload.isActive === false) {
        const totalStock = await this.getWarehouseTotalStock(
          queryRunner.manager,
          id,
        )
        if (totalStock > 0) {
          throw this.exceptionsService.badRequestException({
            type: 'WarehouseHasStockException',
            message: `Kho "${existing.name}" vẫn còn ${totalStock} cuốn tồn kho. Vui lòng chuyển kho hoặc xuất hết trước khi ngưng hoạt động.`,
          })
        }
      }

      if (existing.isDefault && payload.isDefault === false) {
        throw this.exceptionsService.badRequestException({
          type: 'WarehouseValidationException',
          message:
            'Hệ thống phải có ít nhất 1 kho mặc định. Hãy đặt kho khác làm mặc định trước.',
        })
      }

      if (payload.isDefault === true) {
        const nextActive = payload.isActive ?? existing.isActive
        if (!nextActive) {
          throw this.exceptionsService.badRequestException({
            type: 'WarehouseValidationException',
            message: 'Không thể đặt kho đang ngưng hoạt động làm mặc định',
          })
        }
        await queryRunner.manager
          .createQueryBuilder()
          .update(Warehouse)
          .set({ isDefault: false })
          .execute()
      }

      if (payload.code !== undefined) {
        const nextCode = payload.code.trim().toUpperCase()
        if (!nextCode) {
          throw this.exceptionsService.badRequestException({
            type: 'WarehouseValidationException',
            message: 'Mã kho không được để trống',
          })
        }
        if (nextCode !== existing.code) {
          const dup = await queryRunner.manager.findOne(Warehouse, {
            where: { code: nextCode },
          })
          if (dup) {
            throw this.exceptionsService.badRequestException({
              type: 'WarehouseCodeExistsException',
              message: `Mã kho "${nextCode}" đã tồn tại`,
            })
          }
          existing.code = nextCode
        }
      }

      if (payload.name !== undefined) {
        const nextName = payload.name.trim()
        if (!nextName) {
          throw this.exceptionsService.badRequestException({
            type: 'WarehouseValidationException',
            message: 'Tên kho không được để trống',
          })
        }
        existing.name = nextName
      }

      if (payload.address !== undefined) {
        existing.address = payload.address.trim() || undefined
      }

      if (payload.isDefault !== undefined) {
        existing.isDefault = payload.isDefault
      }

      if (payload.isActive !== undefined) {
        existing.isActive = payload.isActive
      }

      const saved = await queryRunner.manager.save(Warehouse, existing)

      await queryRunner.manager.save(
        ActivityLog,
        queryRunner.manager.create(ActivityLog, {
          actorId: actor?.id,
          actorName: actor?.name || 'Admin',
          action: 'UPDATE',
          resourceType: 'Warehouse',
          resourceId: String(saved.id),
          description: `Cập nhật kho ${saved.code} — ${saved.name}`,
          metadata: { ...payload },
        }),
      )

      await queryRunner.commitTransaction()
      await this.redisService.delPattern('books:*')
      return saved
    } catch (error) {
      await queryRunner.rollbackTransaction()
      throw error
    } finally {
      await queryRunner.release()
    }
  }

  async delete(
    id: number,
    actor?: { id?: number; name?: string },
  ): Promise<DeleteWarehouseResult> {
    const queryRunner = this.dataSource.createQueryRunner()
    await queryRunner.connect()
    await queryRunner.startTransaction()

    try {
      const existing = await queryRunner.manager.findOne(Warehouse, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      })
      if (!existing) {
        throw this.exceptionsService.notFoundException({
          type: 'WarehouseNotFoundException',
          message: `Không tìm thấy kho với ID: ${id}`,
        })
      }

      if (existing.isDefault) {
        throw this.exceptionsService.badRequestException({
          type: 'WarehouseDeleteForbiddenException',
          message:
            'Không thể xóa kho mặc định. Vui lòng chuyển mặc định sang kho khác trước.',
        })
      }

      const totalStock = await this.getWarehouseTotalStock(
        queryRunner.manager,
        id,
      )
      if (totalStock > 0) {
        throw this.exceptionsService.badRequestException({
          type: 'WarehouseHasStockException',
          message: `Kho "${existing.name}" vẫn còn ${totalStock} cuốn tồn kho. Vui lòng chuyển kho hoặc xuất hết trước khi xóa.`,
        })
      }

      const [
        importCount,
        exportCount,
        movementCount,
        auditCount,
        orderCount,
        transferCount,
      ] = await Promise.all([
        queryRunner.manager.count(ImportReceipt, {
          where: { warehouseId: id },
        }),
        queryRunner.manager.count(ExportReceipt, {
          where: { warehouseId: id },
        }),
        queryRunner.manager.count(StockMovement, {
          where: { warehouseId: id },
        }),
        queryRunner.manager.count(StockAudit, { where: { warehouseId: id } }),
        queryRunner.manager.count(BookstoreOrder, {
          where: { warehouseId: id },
        }),
        queryRunner.manager
          .createQueryBuilder(WarehouseTransfer, 't')
          .where('t.fromWarehouseId = :id OR t.toWarehouseId = :id', { id })
          .getCount(),
      ])

      const hasHistory =
        importCount +
          exportCount +
          movementCount +
          auditCount +
          orderCount +
          transferCount >
        0

      if (hasHistory) {
        existing.isActive = false
        await queryRunner.manager.save(Warehouse, existing)

        await queryRunner.manager.save(
          ActivityLog,
          queryRunner.manager.create(ActivityLog, {
            actorId: actor?.id,
            actorName: actor?.name || 'Admin',
            action: 'DEACTIVATE',
            resourceType: 'Warehouse',
            resourceId: String(existing.id),
            description: `Ngưng hoạt động kho ${existing.code} — ${existing.name} (đã có lịch sử giao dịch)`,
          }),
        )

        await queryRunner.commitTransaction()
        await this.redisService.delPattern('books:*')
        return {
          deleted: false,
          deactivated: true,
          message:
            'Kho đã phát sinh lịch sử giao dịch nên đã được chuyển sang trạng thái Ngưng hoạt động để bảo toàn sổ kho.',
        }
      }

      await queryRunner.manager.delete(WarehouseStock, { warehouseId: id })
      await queryRunner.manager.delete(Warehouse, { id })

      await queryRunner.manager.save(
        ActivityLog,
        queryRunner.manager.create(ActivityLog, {
          actorId: actor?.id,
          actorName: actor?.name || 'Admin',
          action: 'DELETE',
          resourceType: 'Warehouse',
          resourceId: String(id),
          description: `Xóa kho ${existing.code} — ${existing.name}`,
        }),
      )

      await queryRunner.commitTransaction()
      await this.redisService.delPattern('books:*')
      return {
        deleted: true,
        deactivated: false,
        message: 'Đã xóa kho hàng thành công.',
      }
    } catch (error) {
      await queryRunner.rollbackTransaction()
      throw error
    } finally {
      await queryRunner.release()
    }
  }
}
