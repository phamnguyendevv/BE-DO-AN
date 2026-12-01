import { DataSource } from 'typeorm'

import { OrderStatusEnum } from '@domain/entities/order-enums.entity'

import { BookstoreOrder } from '@infrastructure/databases/postgresql/entities/bookstore-order.entity'
import { OrderHistory } from '@infrastructure/databases/postgresql/entities/order-history.entity'
import { SpxService } from '@infrastructure/services/spx/spx.service'

describe('SpxService', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  function createService(order: any) {
    const orderRepo = {
      findOne: jest.fn().mockResolvedValue(order),
      save: jest.fn().mockResolvedValue(order),
    }
    const historyRepo = {
      create: jest.fn((val) => val),
      save: jest.fn().mockResolvedValue({}),
    }
    const dataSource = {
      getRepository: jest.fn((entity) =>
        entity === OrderHistory ? historyRepo : entity === BookstoreOrder ? orderRepo : orderRepo,
      ),
    } as unknown as DataSource

    return {
      service: new SpxService(dataSource),
      orderRepo,
      historyRepo,
    }
  }

  it('tra cứu theo orderCode tự lấy trackingCode SPX của đơn để gọi API SPX', async () => {
    const { service } = createService({
      id: 10,
      orderCode: 'ORD-20261129-0001',
      trackingCode: 'SPXVN0312345678',
      customerName: 'Nguyễn Văn A',
      customerPhone: '0901234567',
      customerAddress: 'Hà Nội',
      shippingMethod: 'Shopee Xpress (SPX)',
      status: OrderStatusEnum.Shipping,
      subtotal: 150000,
      shippingFee: 25000,
      total: 175000,
      payment: 'UNPAID',
      items: [],
      createdAt: new Date('2026-11-29T08:00:00Z'),
      updatedAt: new Date('2026-11-29T08:00:00Z'),
    })

    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        retcode: 0,
        data: {
          tracking_list: [
            {
              status: '4',
              timestamp: 1732867200,
              message: 'Đang giao hàng tới người nhận',
              location: 'Bưu cục Cầu Giấy',
            },
          ],
        },
      }),
    })
    global.fetch = fetchMock as any

    const result = await service.trackOrder('ord-20261129-0001')

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toContain(
      'sls_tracking_number=SPXVN0312345678',
    )
    expect(result.source).toBe('SPX_API')
    expect(result.trackingCode).toBe('SPXVN0312345678')
    expect(result.order?.orderCode).toBe('ORD-20261129-0001')
  })

  it('không gọi SPX API khi tra theo orderCode nhưng đơn chưa có trackingCode', async () => {
    const { service } = createService({
      id: 11,
      orderCode: 'ORD-20261129-0002',
      trackingCode: null,
      customerName: 'Trần Thị B',
      customerPhone: '0912345678',
      customerAddress: 'TP.HCM',
      shippingMethod: 'Shopee Xpress (SPX)',
      status: OrderStatusEnum.Preparing,
      subtotal: 200000,
      shippingFee: 20000,
      total: 220000,
      payment: 'PAID',
      items: [],
      createdAt: new Date('2026-11-29T09:00:00Z'),
      updatedAt: new Date('2026-11-29T09:00:00Z'),
    })

    const fetchMock = jest.fn()
    global.fetch = fetchMock as any

    const result = await service.trackOrder('ORD-20261129-0002')

    expect(fetchMock).not.toHaveBeenCalled()
    expect(result.source).toBe('SYSTEM_ESTIMATE')
    expect(result.trackingCode).toBe('')
    expect(result.order?.orderCode).toBe('ORD-20261129-0002')
    expect(result.message).toContain('chưa gắn mã vận đơn SPX')
  })

  it('sắp xếp checkpoint mới nhất lên đầu dù SPX trả tăng dần theo timestamp', async () => {
    const { service } = createService(null)

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        retcode: 0,
        data: {
          tracking_list: [
            {
              status: '1',
              timestamp: 1732800000,
              message: 'Đơn hàng đã được tạo',
            },
            {
              status: '5',
              timestamp: 1732900000,
              message: 'Giao hàng thành công',
            },
          ],
        },
      }),
    }) as any

    const result = await service.trackOrder('SPXVN0999888777')

    expect(result.isDelivered).toBe(true)
    expect(result.status).toBe('5')
    expect(result.checkpoints[0].status).toBe('5')
  })

  it('xử lý DELIVERY_FAILED (mã 6) và lưu đủ trường OrderHistory khi syncOrderStatus', async () => {
    const order = {
      id: 22,
      orderCode: 'ORD-20261130-0005',
      trackingCode: 'SPXVN0555666777',
      customerName: 'Lê C',
      customerPhone: '0933444555',
      customerAddress: 'Đà Nẵng',
      shippingMethod: 'Shopee Xpress (SPX)',
      status: OrderStatusEnum.Shipping,
      subtotal: 100000,
      shippingFee: 20000,
      total: 120000,
      payment: 'UNPAID',
      items: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    const { service, orderRepo, historyRepo } = createService(order)

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        retcode: 0,
        data: {
          tracking_list: [
            {
              status: '6',
              timestamp: 1732905000,
              message: 'Giao hàng thất bại - khách không nghe máy',
            },
          ],
        },
      }),
    }) as any

    const syncRes = await service.syncOrderStatus('SPXVN0555666777')

    expect(syncRes.updated).toBe(true)
    expect(syncRes.newStatus).toBe(OrderStatusEnum.Failed)
    expect(orderRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ status: OrderStatusEnum.Failed }),
    )
    expect(historyRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: 22,
        orderCode: 'ORD-20261130-0005',
        action: 'SPX_SYNC',
        title: expect.any(String),
      }),
    )
  })
})
