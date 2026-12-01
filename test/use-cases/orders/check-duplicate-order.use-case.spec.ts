import { ConflictException } from '@nestjs/common'

import { DataSource } from 'typeorm'

import { OrderStatusEnum } from '@domain/entities/order-enums.entity'
import { IBookstoreOrderRepositoryInterface } from '@domain/repositories/bookstore-order.repository.interface'

import { CheckDuplicateOrderUseCase } from '@use-cases/orders/check-duplicate-order.use-case'
import { CreateBookstoreOrderUseCase } from '@use-cases/orders/create-order.use-case'

describe('CheckDuplicateOrderUseCase & CreateBookstoreOrderUseCase duplicate guard', () => {
  it('phát hiện trùng EXACT khi trùng SĐT (kể cả +84) và cùng danh sách sách', async () => {
    const findRecentOrdersByPhone = jest.fn().mockResolvedValue([
      {
        id: 101,
        orderCode: 'ORD-2025010',
        customerName: 'Nguyễn Văn A',
        customerPhone: '0987654321',
        customerAddress: '12 Lê Duẩn, Q1, HCM',
        total: 170000,
        status: OrderStatusEnum.Pending,
        payment: 'UNPAID',
        shippingMethod: 'Shopee Xpress (SPX)',
        trackingCode: 'SPXVN00112233',
        items: [{ bookId: 5, title: 'Đắc Nhân Tâm', quantity: 2, price: 85000 }],
        createdAt: new Date(),
      },
    ])

    const useCase = new CheckDuplicateOrderUseCase({
      findRecentOrdersByPhone,
    } as unknown as IBookstoreOrderRepositoryInterface)

    const result = await useCase.execute({
      customerPhone: '+84 987 654 321',
      items: [{ bookId: 0, bookTitle: 'đắc nhân tâm', quantity: 2 }],
      total: 170000,
    })

    expect(findRecentOrdersByPhone).toHaveBeenCalledWith(
      expect.arrayContaining(['0987654321', '84987654321', '+84987654321']),
      expect.any(Date),
    )
    expect(result.hasDuplicate).toBe(true)
    expect(result.matchLevel).toBe('EXACT')
    expect(result.matchedOrders[0].orderCode).toBe('ORD-2025010')
    expect(result.matchedOrders[0].trackingCode).toBe('SPXVN00112233')
  })

  it('phân loại PHONE_ONLY khi cùng SĐT nhưng khác sách và khác tổng tiền', async () => {
    const useCase = new CheckDuplicateOrderUseCase({
      findRecentOrdersByPhone: jest.fn().mockResolvedValue([
        {
          id: 102,
          orderCode: 'ORD-2025011',
          customerName: 'Trần B',
          customerPhone: '0901234567',
          customerAddress: 'HN',
          total: 90000,
          status: OrderStatusEnum.Confirmed,
          payment: 'PAID',
          shippingMethod: 'Shopee Xpress (SPX)',
          items: [{ bookId: 1, title: 'HSK 4', quantity: 1, price: 90000 }],
          createdAt: new Date(),
        },
      ]),
    } as unknown as IBookstoreOrderRepositoryInterface)

    const result = await useCase.execute({
      customerPhone: '0901234567',
      items: [{ bookId: 2, title: 'HSK 5', quantity: 1 }],
      total: 150000,
    })

    expect(result.hasDuplicate).toBe(true)
    expect(result.matchLevel).toBe('PHONE_ONLY')
    expect(result.matchedOrders[0].matchType).toBe('PHONE_ONLY')
  })

  it('trả về đơn đã lưu trong Redis nếu trùng idempotencyKey mà không tạo đơn mới', async () => {
    const cachedOrder = {
      id: 999,
      orderCode: 'ORD-2025999',
      customerName: 'A',
      customerPhone: '0901234567',
      total: 100000,
    }
    const dataSource = {
      createQueryRunner: jest.fn(),
    } as unknown as DataSource

    const createOrderUseCase = new CreateBookstoreOrderUseCase(
      {} as never,
      {} as never,
      {
        badRequestException: (err: Error) => err,
      } as never,
      {
        getValue: jest.fn().mockResolvedValue(cachedOrder),
        setValue: jest.fn(),
        delPattern: jest.fn(),
      } as never,
      dataSource,
    )

    const result = await createOrderUseCase.execute({
      customerName: 'A',
      customerPhone: '0901234567',
      customerAddress: 'HCM',
      items: [{ bookId: 0, title: 'Sách A', quantity: 1, price: 100000 }],
      idempotencyKey: 'key-123',
    })

    expect(result).toBe(cachedOrder)
    expect(dataSource.createQueryRunner).not.toHaveBeenCalled()
  })

  it('ném ConflictException khi phát hiện đơn trùng EXACT và chưa bật forceCreate', async () => {
    const dupChecker = {
      execute: jest.fn().mockResolvedValue({
        hasDuplicate: true,
        matchLevel: 'EXACT',
        matchedOrders: [
          {
            id: 55,
            orderCode: 'ORD-2025055',
            matchType: 'EXACT',
            reason: 'Trùng SĐT và sản phẩm với đơn ORD-2025055',
          },
        ],
      }),
    } as unknown as CheckDuplicateOrderUseCase

    const createOrderUseCase = new CreateBookstoreOrderUseCase(
      {} as never,
      {} as never,
      {
        badRequestException: (err: Error) => err,
      } as never,
      {
        getValue: jest.fn().mockResolvedValue(null),
        setValue: jest.fn(),
        delPattern: jest.fn(),
      } as never,
      { createQueryRunner: jest.fn() } as unknown as DataSource,
      dupChecker,
    )

    await expect(
      createOrderUseCase.execute({
        customerName: 'A',
        customerPhone: '0901234567',
        customerAddress: 'HCM',
        items: [{ bookId: 0, title: 'Sách A', quantity: 1, price: 100000 }],
      }),
    ).rejects.toBeInstanceOf(ConflictException)
  })
})
