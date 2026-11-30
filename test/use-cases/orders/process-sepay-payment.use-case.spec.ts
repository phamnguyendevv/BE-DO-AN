import { DataSource } from 'typeorm'

import {
  OrderStatusEnum,
  PaymentStatusEnum,
} from '@domain/entities/order-enums.entity'
import { IBookstoreOrderRepositoryInterface } from '@domain/repositories/bookstore-order.repository.interface'
import { IPaymentGateway } from '@domain/services/payment-gateway.interface'
import { IRedisCacheService } from '@domain/services/redis.interface'

import { ProcessSepayPaymentUseCase } from '@use-cases/orders/process-sepay-payment.use-case'

import { BookstoreOrder } from '@infrastructure/databases/postgresql/entities/bookstore-order.entity'
import { OrderHistory } from '@infrastructure/databases/postgresql/entities/order-history.entity'
import { PaymentTransaction } from '@infrastructure/databases/postgresql/entities/payment-transaction.entity'
import { SystemSettingsService } from '@infrastructure/services/settings/system-settings.service'

describe('ProcessSepayPaymentUseCase', () => {
  let useCase: ProcessSepayPaymentUseCase
  let orderQueryBuilder: {
    setLock: jest.Mock
    where: jest.Mock
    andWhere: jest.Mock
    orderBy: jest.Mock
    take: jest.Mock
    getOne: jest.Mock
    getMany: jest.Mock
  }
  let queryRunner: {
    connect: jest.Mock
    startTransaction: jest.Mock
    commitTransaction: jest.Mock
    rollbackTransaction: jest.Mock
    release: jest.Mock
    manager: {
      findOne: jest.Mock
      createQueryBuilder: jest.Mock
      create: jest.Mock
      save: jest.Mock
    }
  }
  let redisService: jest.Mocked<Pick<IRedisCacheService, 'delPattern'>>
  let paymentGateway: jest.Mocked<IPaymentGateway>
  let settingsService: jest.Mocked<
    Pick<SystemSettingsService, 'getSepaySettings'>
  >

  beforeEach(() => {
    orderQueryBuilder = {
      setLock: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(null),
      getMany: jest.fn().mockResolvedValue([]),
    }

    queryRunner = {
      connect: jest.fn().mockResolvedValue(undefined),
      startTransaction: jest.fn().mockResolvedValue(undefined),
      commitTransaction: jest.fn().mockResolvedValue(undefined),
      rollbackTransaction: jest.fn().mockResolvedValue(undefined),
      release: jest.fn().mockResolvedValue(undefined),
      manager: {
        findOne: jest.fn().mockResolvedValue(null),
        createQueryBuilder: jest.fn().mockReturnValue(orderQueryBuilder),
        create: jest.fn((_entity, data) => data),
        save: jest.fn((_entity, data) => Promise.resolve(data)),
      },
    }

    const dataSource = {
      createQueryRunner: jest.fn().mockReturnValue(queryRunner),
    } as unknown as DataSource

    settingsService = {
      getSepaySettings: jest.fn().mockResolvedValue({
        bank: 'MBBank',
        accountNumber: '00977512982',
        accountName: 'BOOKSTORE',
        qrTemplate: 'compact',
      }),
    }

    redisService = {
      delPattern: jest.fn().mockResolvedValue(undefined),
    }

    paymentGateway = {
      emitPaymentSuccess: jest.fn(),
    }

    useCase = new ProcessSepayPaymentUseCase(
      {} as IBookstoreOrderRepositoryInterface,
      dataSource,
      settingsService as unknown as SystemSettingsService,
      redisService as unknown as IRedisCacheService,
      paymentGateway,
    )
  })

  it('ignores outgoing transfers where transferType is not in', async () => {
    const result = await useCase.execute({
      transferType: 'out',
      transferAmount: 100000,
      content: 'ORD-2025001',
    })

    expect(result.success).toBe(true)
    expect(queryRunner.connect).not.toHaveBeenCalled()
  })

  it('does not treat digits inside referenceCode as an order code', async () => {
    const result = await useCase.execute({
      id: 101,
      transferType: 'in',
      transferAmount: 150000,
      content: 'CHUYEN KHOAN KHONG GHI MA',
      description: 'Bank trace',
      referenceCode: 'FT20250019',
      accountNumber: '00977512982',
    })

    expect(result.success).toBe(false)
    expect(orderQueryBuilder.getOne).not.toHaveBeenCalled()
  })

  it('uses sepay:<id> as idempotency key when referenceCode is missing even if code is present', async () => {
    const order = {
      id: 10,
      orderCode: 'ORD-2025001-5',
      total: '150000.00',
      status: OrderStatusEnum.Pending,
      payment: PaymentStatusEnum.Unpaid,
      shippingMethod: 'Giao tại quầy (POS)',
    } as unknown as BookstoreOrder
    orderQueryBuilder.getOne.mockResolvedValue(order)

    const result = await useCase.execute({
      id: 9988,
      code: 'ORD20250015',
      transferType: 'in',
      transferAmount: 150000,
      content: 'Thanh toan ORD-2025001-5',
      accountNumber: '00977512982',
    })

    expect(result).toMatchObject({
      success: true,
      orderCode: 'ORD-2025001-5',
      status: OrderStatusEnum.Delivered,
      payment: PaymentStatusEnum.Paid,
    })
    expect(queryRunner.manager.findOne).toHaveBeenCalledWith(
      PaymentTransaction,
      { where: { referenceCode: 'sepay:9988' } },
    )
    expect(queryRunner.manager.save).toHaveBeenCalledWith(
      PaymentTransaction,
      expect.objectContaining({ referenceCode: 'sepay:9988' }),
    )
    expect(queryRunner.manager.save).toHaveBeenCalledWith(
      OrderHistory,
      expect.objectContaining({ orderCode: 'ORD-2025001-5' }),
    )
    expect(paymentGateway.emitPaymentSuccess).toHaveBeenCalledWith(
      expect.objectContaining({
        orderCode: 'ORD-2025001-5',
        amount: 150000,
        paymentStatus: PaymentStatusEnum.Paid,
      }),
    )
  })

  it('rejects cancelled orders even when expiresAt is null', async () => {
    const cancelledOrder = {
      id: 11,
      orderCode: 'ORD-2025002',
      total: 200000,
      status: OrderStatusEnum.Cancelled,
      payment: PaymentStatusEnum.Unpaid,
      expiresAt: null,
    } as unknown as BookstoreOrder
    orderQueryBuilder.getOne.mockResolvedValue(cancelledOrder)

    const result = await useCase.execute({
      id: 555,
      referenceCode: 'MBVCB.555',
      transferType: 'in',
      transferAmount: 200000,
      content: 'ORD-2025002',
      accountNumber: '00977512982',
    })

    expect(result.success).toBe(false)
    expect(result.status).toBe(OrderStatusEnum.Cancelled)
    expect(queryRunner.rollbackTransaction).toHaveBeenCalled()
    expect(queryRunner.commitTransaction).not.toHaveBeenCalled()
  })

  it('rejects expired POS orders', async () => {
    const expiredOrder = {
      id: 12,
      orderCode: 'ORD-2025003',
      total: 120000,
      status: OrderStatusEnum.Pending,
      payment: PaymentStatusEnum.Unpaid,
      expiresAt: new Date(Date.now() - 60_000),
    } as unknown as BookstoreOrder
    orderQueryBuilder.getOne.mockResolvedValue(expiredOrder)

    const result = await useCase.execute({
      id: 556,
      referenceCode: 'MBVCB.556',
      transferType: 'in',
      transferAmount: 120000,
      content: 'ORD-2025003',
      accountNumber: '00977512982',
    })

    expect(result.success).toBe(false)
    expect(queryRunner.rollbackTransaction).toHaveBeenCalled()
  })

  it('rejects ambiguous amount-only fallback when multiple unpaid pending orders match', async () => {
    orderQueryBuilder.getMany.mockResolvedValue([
      { id: 1, orderCode: 'ORD-2025010', total: 100000 },
      { id: 2, orderCode: 'ORD-2025011', total: 100000 },
    ])

    const result = await useCase.execute({
      id: 557,
      referenceCode: 'MBVCB.557',
      transferType: 'in',
      transferAmount: 100000,
      content: 'Chuyen khoan khong ma don',
      accountNumber: '00977512982',
    })

    expect(result.success).toBe(false)
    expect(queryRunner.rollbackTransaction).toHaveBeenCalled()
    expect(queryRunner.commitTransaction).not.toHaveBeenCalled()
  })

  it('confirms online order when amount-only fallback matches uniquely', async () => {
    const pendingOrder = {
      id: 15,
      orderCode: 'ORD-2025015',
      total: 350000,
      status: OrderStatusEnum.Pending,
      payment: PaymentStatusEnum.Unpaid,
      shippingMethod: 'Giao Hàng Nhanh (GHN)',
      expiresAt: null,
    } as unknown as BookstoreOrder
    orderQueryBuilder.getMany.mockResolvedValue([pendingOrder])

    const result = await useCase.execute({
      id: 558,
      referenceCode: 'MBVCB.558',
      transferType: 'in',
      transferAmount: 350000,
      content: 'Chuyen khoan mua sach',
      accountNumber: '00977512982',
    })

    expect(result).toMatchObject({
      success: true,
      orderCode: 'ORD-2025015',
      status: OrderStatusEnum.Confirmed,
      payment: PaymentStatusEnum.Paid,
      total: 350000,
    })
    expect(queryRunner.commitTransaction).toHaveBeenCalled()
  })

  it('rejects transfer when accountNumber does not match configured account', async () => {
    const order = {
      id: 16,
      orderCode: 'ORD-2025016',
      total: 100000,
      status: OrderStatusEnum.Pending,
      payment: PaymentStatusEnum.Unpaid,
    } as unknown as BookstoreOrder
    orderQueryBuilder.getOne.mockResolvedValue(order)

    const result = await useCase.execute({
      id: 559,
      referenceCode: 'MBVCB.559',
      transferType: 'in',
      transferAmount: 100000,
      content: 'ORD-2025016',
      accountNumber: '99999999999',
    })

    expect(result.success).toBe(false)
    expect(queryRunner.rollbackTransaction).toHaveBeenCalled()
  })
})
