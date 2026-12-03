import { ConflictException, Inject, Injectable, Optional } from '@nestjs/common'

import { DataSource } from 'typeorm'

import {
  generateNextCode,
  lockOrInitWarehouseStock,
  resolveWarehouse,
  syncBookTotalStock,
} from '@use-cases/inventory/stock.helper'
import { CheckDuplicateOrderUseCase } from '@use-cases/orders/check-duplicate-order.use-case'

import {
  BookstoreOrderEntity,
  CreateOrderInput,
} from '@domain/entities/bookstore-order.entity'
import {
  OrderStatusEnum,
  PaymentStatusEnum,
} from '@domain/entities/order-enums.entity'
import { OrderHistoryActionEnum } from '@domain/entities/order-history.entity'
import { StockMovementTypeEnum } from '@domain/entities/stock-movement.entity'
import { EXCEPTIONS, IException } from '@domain/exceptions/exceptions.interface'
import {
  BOOK_REPOSITORY,
  IBookRepositoryInterface,
} from '@domain/repositories/book.repository.interface'
import {
  BOOKSTORE_ORDER_REPOSITORY,
  IBookstoreOrderRepositoryInterface,
} from '@domain/repositories/bookstore-order.repository.interface'
import {
  IRedisCacheService,
  REDIS_SERVICE,
} from '@domain/services/redis.interface'

import { ActivityLog } from '@infrastructure/databases/postgresql/entities/activity-log.entity'
import { Book } from '@infrastructure/databases/postgresql/entities/book.entity'
import { BookstoreOrder } from '@infrastructure/databases/postgresql/entities/bookstore-order.entity'
import { Customer } from '@infrastructure/databases/postgresql/entities/customer.entity'
import { OrderHistory } from '@infrastructure/databases/postgresql/entities/order-history.entity'
import { StockMovement } from '@infrastructure/databases/postgresql/entities/stock-movement.entity'
import { WarehouseStock } from '@infrastructure/databases/postgresql/entities/warehouse-stock.entity'

export { CreateOrderInput }

@Injectable()
export class CreateBookstoreOrderUseCase {
  constructor(
    @Inject(BOOKSTORE_ORDER_REPOSITORY)
    private readonly orderRepository: IBookstoreOrderRepositoryInterface,
    @Inject(BOOK_REPOSITORY)
    private readonly bookRepository: IBookRepositoryInterface,
    @Inject(EXCEPTIONS)
    private readonly exceptionsService: IException,
    @Inject(REDIS_SERVICE)
    private readonly redisService: IRedisCacheService,
    private readonly dataSource: DataSource,
    @Optional()
    private readonly checkDuplicateOrderUseCase?: CheckDuplicateOrderUseCase,
  ) {}

  async execute(dto: CreateOrderInput): Promise<BookstoreOrderEntity> {
    if (!dto.customerName || !dto.customerPhone) {
      throw this.exceptionsService.badRequestException({
        type: 'OrderValidationException',
        message: 'Tên và số điện thoại khách hàng là bắt buộc',
      })
    }

    if (!dto.items || dto.items.length === 0) {
      throw this.exceptionsService.badRequestException({
        type: 'OrderValidationException',
        message: 'Đơn hàng phải có ít nhất 1 sản phẩm',
      })
    }

    for (const item of dto.items) {
      if (!item.quantity || item.quantity <= 0) {
        throw this.exceptionsService.badRequestException({
          type: 'OrderValidationException',
          message: 'Số lượng sản phẩm trong đơn phải lớn hơn 0',
        })
      }
    }

    const idempotencyKey = dto.idempotencyKey?.trim()
    const idempotencyCacheKey = idempotencyKey
      ? `order:idempotency:${idempotencyKey}`
      : ''
    if (idempotencyCacheKey) {
      try {
        const cachedOrder =
          await this.redisService.getValue<BookstoreOrderEntity>(
            idempotencyCacheKey,
          )
        if (cachedOrder?.orderCode) {
          return cachedOrder
        }
      } catch {
        // Bỏ qua lỗi cache đọc idempotency để không chặn luồng chính
      }
    }

    const isPosOrder =
      dto.shippingMethod?.includes('POS') ||
      dto.shippingMethod?.includes('quầy') ||
      dto.status === OrderStatusEnum.Delivered

    if (
      !isPosOrder &&
      !dto.forceCreate &&
      this.checkDuplicateOrderUseCase
    ) {
      const incomingSubtotal = dto.items.reduce(
        (s, it) => s + Number(it.price || 0) * Number(it.quantity || 1),
        0,
      )
      const incomingTotal = Math.max(
        0,
        incomingSubtotal - (dto.discount || 0) + (dto.shippingFee || 0),
      )

      const dupResult = await this.checkDuplicateOrderUseCase.execute({
        customerPhone: dto.customerPhone,
        items: dto.items,
        total: incomingTotal,
        windowHours: 24,
      })

      const exactMatch = dupResult.matchedOrders.find(
        (m) => m.matchType === 'EXACT',
      )
      if (exactMatch) {
        throw new ConflictException({
          type: 'DuplicateOrderException',
          message: `${exactMatch.reason}. Vui lòng kiểm tra lại hoặc xác nhận tạo đơn mới.`,
          duplicateOrder: exactMatch,
        })
      }
    }

    const queryRunner = this.dataSource.createQueryRunner()
    await queryRunner.connect()
    await queryRunner.startTransaction()

    try {
      const warehouse = await resolveWarehouse(
        queryRunner.manager,
        this.exceptionsService,
        dto.warehouseId,
      )

      // 1. Aggregate quantities by bookId so duplicate items cannot bypass stock check
      const aggregatedByBookId = new Map<number, number>()
      for (const item of dto.items) {
        const bookIdNum =
          typeof item.bookId === 'number'
            ? item.bookId
            : parseInt(String(item.bookId), 10)
        if (isNaN(bookIdNum) || bookIdNum <= 0) {
          throw this.exceptionsService.badRequestException({
            type: 'OrderValidationException',
            message: `Mã sách không hợp lệ: ${item.bookId}`,
          })
        }
        aggregatedByBookId.set(
          bookIdNum,
          (aggregatedByBookId.get(bookIdNum) ?? 0) + Number(item.quantity),
        )
      }

      // 2. Lock books & warehouse stocks in sorted bookId order and validate stock
      const lockedEntries: Array<{
        book: Book
        ws: WarehouseStock
        totalQty: number
      }> = []
      const sortedBookIds = Array.from(aggregatedByBookId.keys()).sort(
        (a, b) => a - b,
      )
      for (const bookIdNum of sortedBookIds) {
        const totalQty = aggregatedByBookId.get(bookIdNum)!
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
        const available = Number(ws.stock)
        if (available < totalQty) {
          throw this.exceptionsService.badRequestException({
            type: 'OrderStockShortageException',
            message:
              available <= 0
                ? `Sách "${book.title}" đã hết hàng tại "${warehouse.name}". Vui lòng chọn kho khác!`
                : `Sách "${book.title}" tại "${warehouse.name}" chỉ còn ${available} cuốn, không đủ số lượng ${totalQty}`,
          })
        }
        lockedEntries.push({ book, ws, totalQty })
      }

      // 3. Generate or use provided order code
      let orderCode = dto.orderCode?.trim()
      if (orderCode) {
        const existing = await queryRunner.manager.findOne(BookstoreOrder, {
          where: { orderCode },
        })
        if (existing) {
          orderCode = await generateNextCode(
            queryRunner.manager,
            BookstoreOrder,
            orderCode,
            0,
          )
        }
      } else {
        orderCode = await generateNextCode(
          queryRunner.manager,
          BookstoreOrder,
          'ORD',
          2025000,
        )
      }

      // 4. Decrement warehouse stock, sync total book stock & record movements
      const actorName = dto.actor || 'System/Order'
      for (const { book, ws, totalQty } of lockedEntries) {
        const beforeStock = Number(ws.stock)
        const afterStock = beforeStock - totalQty

        ws.stock = afterStock
        await queryRunner.manager.save(WarehouseStock, ws)

        await syncBookTotalStock(queryRunner.manager, book)

        const movement = queryRunner.manager.create(StockMovement, {
          warehouseId: warehouse.id,
          warehouseName: warehouse.name,
          bookId: book.id,
          bookTitle: book.title,
          type: StockMovementTypeEnum.Sale,
          quantity: -totalQty,
          beforeStock,
          afterStock,
          referenceCode: orderCode,
          note: `Bán theo đơn: ${orderCode} tại [${warehouse.name}] (Khách: ${dto.customerName})`,
          createdBy: actorName,
          createdById: dto.actorId,
        })
        await queryRunner.manager.save(StockMovement, movement)
      }

      const customer = dto.customerId
        ? await queryRunner.manager.findOne(Customer, {
            where: { id: dto.customerId },
          })
        : await queryRunner.manager.findOne(Customer, {
            where: { phone: dto.customerPhone },
          })
      const savedCustomer =
        customer ||
        (await queryRunner.manager.save(
          Customer,
          queryRunner.manager.create(Customer, {
            name: dto.customerName,
            phone: dto.customerPhone,
            address: dto.customerAddress,
          }),
        ))

      // 5. Financial totals
      const subtotal = dto.items.reduce(
        (s, it) => s + it.price * it.quantity,
        0,
      )
      const discount = dto.discount || 0
      const shippingFee = dto.shippingFee || 0
      const total = Math.max(0, subtotal - discount + shippingFee)

      // 6. Determine status and payment
      const isPos =
        dto.shippingMethod?.includes('POS') ||
        dto.shippingMethod?.includes('quầy') ||
        dto.status === OrderStatusEnum.Delivered

      const status =
        dto.status ||
        (isPos ? OrderStatusEnum.Delivered : OrderStatusEnum.Pending)
      const payment =
        dto.payment ||
        (isPos ? PaymentStatusEnum.Paid : PaymentStatusEnum.Unpaid)
      const expiresAt =
        isPos &&
        status === OrderStatusEnum.Pending &&
        payment === PaymentStatusEnum.Unpaid
          ? new Date(Date.now() + 5 * 60 * 1000)
          : null

      // 7. Save order
      const order = queryRunner.manager.create(BookstoreOrder, {
        orderCode,
        customerName: dto.customerName,
        customerPhone: dto.customerPhone,
        customerId: savedCustomer.id,
        customerAddress: dto.customerAddress,
        provinceId: dto.provinceId,
        districtId: dto.districtId,
        wardCode: dto.wardCode,
        items: dto.items,
        subtotal,
        discount,
        shippingFee,
        total,
        payment,
        shippingMethod: dto.shippingMethod || 'Giao Hàng Nhanh (GHN)',
        trackingCode: dto.trackingCode,
        warehouseId: warehouse.id,
        warehouseName: warehouse.name,
        status,
        note: dto.note,
        expiresAt,
      })

      const savedOrder = await queryRunner.manager.save(BookstoreOrder, order)

      // 8. Save Order History
      const history = queryRunner.manager.create(OrderHistory, {
        orderId: savedOrder.id,
        orderCode: savedOrder.orderCode,
        action: OrderHistoryActionEnum.Created,
        toStatus: String(savedOrder.status),
        toPayment: String(savedOrder.payment),
        title: isPos ? 'Tạo đơn hàng tại quầy (POS)' : 'Tạo đơn hàng mới',
        note:
          dto.note ||
          `Đơn hàng mới tạo tại ${warehouse.name} gồm ${dto.items.length} sản phẩm, tổng tiền: ${Number(savedOrder.total).toLocaleString('vi-VN')}đ`,
        actor: dto.actor || (isPos ? 'Bán tại quầy (POS)' : 'Staff/Admin'),
        actorRole: dto.actorRole,
        metadata: {
          warehouseId: warehouse.id,
          warehouseName: warehouse.name,
          itemsCount: dto.items.length,
          subtotal: Number(savedOrder.subtotal),
          discount: Number(savedOrder.discount),
          shippingFee: Number(savedOrder.shippingFee),
          total: Number(savedOrder.total),
          shippingMethod: savedOrder.shippingMethod,
          items: dto.items.map((i) => ({
            title: i.title,
            quantity: i.quantity,
            price: i.price,
          })),
        },
      })
      await queryRunner.manager.save(OrderHistory, history)

      savedCustomer.totalOrders += 1
      savedCustomer.totalSpent =
        Number(savedCustomer.totalSpent) + Number(savedOrder.total)
      savedCustomer.lastOrderAt = new Date()
      await queryRunner.manager.save(Customer, savedCustomer)
      await queryRunner.manager.save(
        ActivityLog,
        queryRunner.manager.create(ActivityLog, {
          actorId: dto.actorId,
          actorName:
            dto.actor || (isPos ? 'Bán tại quầy (POS)' : 'Staff/Admin'),
          actorRole: dto.actorRole,
          action: 'CREATE',
          resourceType: 'BookstoreOrder',
          resourceId: String(savedOrder.id),
          description: `Tạo đơn hàng ${savedOrder.orderCode} (${warehouse.name})`,
          metadata: {
            warehouseId: warehouse.id,
            warehouseName: warehouse.name,
            total: Number(savedOrder.total),
            customerId: savedCustomer.id,
          },
        }),
      )

      await queryRunner.commitTransaction()

      if (idempotencyCacheKey) {
        try {
          await this.redisService.setValue(idempotencyCacheKey, savedOrder, 600)
        } catch {
          // Không chặn phản hồi nếu ghi cache idempotency lỗi
        }
      }

      await this.redisService.delPattern('orders:*')
      await this.redisService.delPattern('books:*')

      return savedOrder
    } catch (err) {
      await queryRunner.rollbackTransaction()
      throw err
    } finally {
      await queryRunner.release()
    }
  }
}
