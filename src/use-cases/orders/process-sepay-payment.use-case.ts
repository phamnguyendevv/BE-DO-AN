import { Inject, Injectable, Logger, Optional } from '@nestjs/common'

import { DataSource } from 'typeorm'

import { ISePayWebhookInput } from '@domain/entities/bookstore-order.entity'
import {
  OrderStatusEnum,
  PaymentStatusEnum,
} from '@domain/entities/order-enums.entity'
import { OrderHistoryActionEnum } from '@domain/entities/order-history.entity'
import {
  BOOKSTORE_ORDER_REPOSITORY,
  IBookstoreOrderRepositoryInterface,
} from '@domain/repositories/bookstore-order.repository.interface'
import {
  IPaymentGateway,
  PAYMENT_GATEWAY,
} from '@domain/services/payment-gateway.interface'
import {
  IRedisCacheService,
  REDIS_SERVICE,
} from '@domain/services/redis.interface'

import { BookstoreOrder } from '@infrastructure/databases/postgresql/entities/bookstore-order.entity'
import { OrderHistory } from '@infrastructure/databases/postgresql/entities/order-history.entity'
import { PaymentTransaction } from '@infrastructure/databases/postgresql/entities/payment-transaction.entity'
import { SystemSettingsService } from '@infrastructure/services/settings/system-settings.service'

export interface ProcessSepayResult {
  success: boolean
  message: string
  orderCode?: string
  status?: string
  payment?: string
  total?: number
  error?: string
}

const NON_PAYABLE_ORDER_STATUSES: ReadonlySet<string> = new Set([
  OrderStatusEnum.Cancelled,
  OrderStatusEnum.Returned,
  OrderStatusEnum.Failed,
])

@Injectable()
export class ProcessSepayPaymentUseCase {
  private readonly logger = new Logger(ProcessSepayPaymentUseCase.name)

  constructor(
    @Inject(BOOKSTORE_ORDER_REPOSITORY)
    private readonly orderRepository: IBookstoreOrderRepositoryInterface,
    private readonly dataSource: DataSource,
    private readonly settingsService: SystemSettingsService,
    @Optional()
    @Inject(REDIS_SERVICE)
    private readonly redisService?: IRedisCacheService,
    @Optional()
    @Inject(PAYMENT_GATEWAY)
    private readonly paymentGateway?: IPaymentGateway,
  ) {}

  private extractOrderCodeCandidates(payload: ISePayWebhookInput): {
    candidates: string[]
    primaryOrderCode?: string
  } {
    const primaryText = `${payload.content || ''} ${payload.code || ''}`
    const fullText = `${primaryText} ${payload.description || ''}`
    this.logger.log(`Scanning text for order code: "${fullText.trim()}"`)

    const prefixedMatch = fullText.match(/(DH|ORD)[-_]?(\d+(?:-\d+)?)/i)
    if (prefixedMatch) {
      const prefix = prefixedMatch[1].toUpperCase()
      const core = prefixedMatch[2]
      const compactCore = core.replace(/-/g, '')
      const rawUpper = prefixedMatch[0].toUpperCase()
      const primaryOrderCode = `${prefix}-${core}`

      const candidates = Array.from(
        new Set([
          rawUpper,
          primaryOrderCode,
          `${prefix}${compactCore}`,
          `DH-${core}`,
          `DH${compactCore}`,
          `ORD-${core}`,
          `ORD${compactCore}`,
        ]),
      )

      return { candidates, primaryOrderCode }
    }

    const numericMatch = primaryText.match(/\b(\d{4,10})\b/)
    if (numericMatch) {
      const digits = numericMatch[1]
      const primaryOrderCode = `DH-${digits}`
      const candidates = Array.from(
        new Set([
          digits,
          `DH-${digits}`,
          `DH${digits}`,
          `ORD-${digits}`,
          `ORD${digits}`,
        ]),
      )
      return { candidates, primaryOrderCode }
    }

    return { candidates: [] }
  }

  private resolveIdempotencyKey(payload: ISePayWebhookInput): string {
    const ref = String(payload.referenceCode || '').trim()
    if (ref) return ref

    if (
      payload.id !== undefined &&
      payload.id !== null &&
      String(payload.id).trim() !== ''
    ) {
      return `sepay:${String(payload.id).trim()}`
    }

    return ''
  }

  async execute(payload: ISePayWebhookInput): Promise<ProcessSepayResult> {
    this.logger.log(`SePay Webhook received: ${JSON.stringify(payload)}`)

    if (payload.transferType && payload.transferType.toLowerCase() !== 'in') {
      return {
        success: true,
        message: 'Bỏ qua giao dịch chuyển tiền đi (transferType != in)',
      }
    }

    const { candidates: codeCandidates, primaryOrderCode } =
      this.extractOrderCodeCandidates(payload)
    const referenceCode = this.resolveIdempotencyKey(payload)

    const configuredAccount = (
      await this.settingsService.getSepaySettings()
    ).accountNumber.trim()
    const queryRunner = this.dataSource.createQueryRunner()
    await queryRunner.connect()
    await queryRunner.startTransaction()

    try {
      if (referenceCode) {
        const existingTx = await queryRunner.manager.findOne(
          PaymentTransaction,
          {
            where: { referenceCode },
          },
        )
        if (existingTx) {
          this.logger.warn(
            `SePay Webhook duplicate referenceCode: ${referenceCode}`,
          )
          await queryRunner.rollbackTransaction()
          return {
            success: true,
            message: 'Giao dịch đã được xử lý trước đó (Idempotency duplicate)',
            orderCode: existingTx.orderCode,
            status: existingTx.status,
          }
        }
      }

      let order: BookstoreOrder | null = null

      if (codeCandidates.length > 0) {
        order = await queryRunner.manager
          .createQueryBuilder(BookstoreOrder, 'order')
          .setLock('pessimistic_write')
          .where(
            'UPPER(order.orderCode) IN (:...candidates) OR UPPER(order.trackingCode) IN (:...candidates)',
            { candidates: codeCandidates },
          )
          .getOne()
      }

      const transferAmount = Number(payload.transferAmount || 0)

      if (!order && transferAmount > 0) {
        const amountMatches = await queryRunner.manager
          .createQueryBuilder(BookstoreOrder, 'order')
          .setLock('pessimistic_write')
          .where('order.status = :status', { status: OrderStatusEnum.Pending })
          .andWhere('order.payment = :payment', {
            payment: PaymentStatusEnum.Unpaid,
          })
          .andWhere('order.total = :total', { total: transferAmount })
          .andWhere('(order.expiresAt IS NULL OR order.expiresAt > :now)', {
            now: new Date(),
          })
          .orderBy('order.createdAt', 'DESC')
          .take(2)
          .getMany()

        if (amountMatches.length === 1) {
          order = amountMatches[0]
        } else if (amountMatches.length > 1) {
          await queryRunner.rollbackTransaction()
          this.logger.warn(
            `Ambiguous SePay transfer of ${transferAmount}đ matched multiple pending unpaid orders without order code`,
          )
          return {
            success: false,
            message:
              'Có nhiều đơn hàng chờ thanh toán cùng số tiền, cần ghi rõ mã đơn hàng trong nội dung chuyển khoản',
          }
        }
      }

      if (!order) {
        // Standard rule: a webhook only confirms an existing order.
        // Never auto-create an order (with placeholder customer data)
        // from an unverified incoming transfer.
        await queryRunner.rollbackTransaction()
        return {
          success: false,
          message: 'Không tìm thấy đơn hàng khớp với nội dung chuyển khoản',
          orderCode: primaryOrderCode,
        }
      }

      const orderTotal = Number(order.total || 0)
      this.logger.log(
        `Khớp đơn hàng ${order.orderCode} (Tổng: ${orderTotal}đ, Số tiền nhận: ${transferAmount}đ)`,
      )

      if (order.payment === PaymentStatusEnum.Paid) {
        await queryRunner.rollbackTransaction()
        return {
          success: true,
          message: 'Đơn hàng đã được xác nhận thanh toán trước đó',
          orderCode: order.orderCode,
          status: String(order.status),
          payment: String(order.payment),
          total: orderTotal,
        }
      }

      if (
        order.expiresAt &&
        (new Date(order.expiresAt).getTime() <= Date.now() ||
          order.status !== OrderStatusEnum.Pending)
      ) {
        await queryRunner.rollbackTransaction()
        return {
          success: false,
          message:
            'Đơn POS đã hết thời gian hoặc không còn ở trạng thái chờ thanh toán',
          orderCode: order.orderCode,
          status: String(order.status),
          payment: String(order.payment),
          total: orderTotal,
        }
      }

      if (NON_PAYABLE_ORDER_STATUSES.has(String(order.status))) {
        await queryRunner.rollbackTransaction()
        return {
          success: false,
          message: `Đơn hàng đang ở trạng thái ${order.status}, không thể xác nhận thanh toán`,
          orderCode: order.orderCode,
          status: String(order.status),
          payment: String(order.payment),
          total: orderTotal,
        }
      }

      if (
        payload.accountNumber &&
        configuredAccount &&
        payload.accountNumber.trim() !== configuredAccount
      ) {
        await queryRunner.rollbackTransaction()
        return {
          success: false,
          message:
            'Tài khoản nhận tiền không khớp với tài khoản SePay đã cấu hình',
          orderCode: order.orderCode,
          total: orderTotal,
        }
      }

      if (!transferAmount || transferAmount !== orderTotal) {
        await queryRunner.rollbackTransaction()
        return {
          success: false,
          message: 'Số tiền chuyển khoản không khớp với tổng tiền đơn hàng',
          orderCode: order.orderCode,
          total: orderTotal,
        }
      }

      const previousStatus = String(order.status)
      const previousPayment = String(order.payment)

      order.payment = PaymentStatusEnum.Paid
      if (order.status === OrderStatusEnum.Pending) {
        if (
          order.shippingMethod?.includes('POS') ||
          order.shippingMethod?.includes('quầy')
        ) {
          order.status = OrderStatusEnum.Delivered
        } else {
          order.status = OrderStatusEnum.Confirmed
        }
      }

      const updatedOrder = await queryRunner.manager.save(BookstoreOrder, order)

      // Save Order History for Matched Order
      const history = queryRunner.manager.create(OrderHistory, {
        orderId: updatedOrder.id,
        orderCode: updatedOrder.orderCode,
        action: OrderHistoryActionEnum.SepayPayment,
        fromStatus: previousStatus,
        toStatus: String(updatedOrder.status),
        fromPayment: previousPayment,
        toPayment: PaymentStatusEnum.Paid,
        title: 'Xác nhận thanh toán tự động qua SePay QR',
        note: `Nhận ${transferAmount.toLocaleString('vi-VN')}đ qua SePay (${payload.gateway || 'Ngân hàng'}). Mã tham chiếu: ${referenceCode || payload.code || 'N/A'}. Nội dung: "${payload.content || ''}". Trạng thái đơn: ${previousStatus} → ${updatedOrder.status}.`,
        actor: 'SePay Webhook',
        actorRole: 'WEBHOOK',
        metadata: {
          transferAmount,
          orderTotal,
          gateway: payload.gateway,
          transactionDate: payload.transactionDate,
          accountNumber: payload.accountNumber,
          content: payload.content,
          referenceCode: referenceCode || payload.code,
        },
      })
      await queryRunner.manager.save(OrderHistory, history)

      if (referenceCode) {
        const paymentTx = queryRunner.manager.create(PaymentTransaction, {
          referenceCode,
          gateway: payload.gateway,
          accountNumber: payload.accountNumber,
          transferAmount,
          orderCode: updatedOrder.orderCode,
          orderId: updatedOrder.id,
          content: payload.content,
          status: 'SUCCESS',
          rawPayload: payload as unknown as Record<string, unknown>,
        })
        await queryRunner.manager.save(PaymentTransaction, paymentTx)
      }

      await queryRunner.commitTransaction()

      await this.redisService?.delPattern('orders:*')

      // Push real-time payment update via WebSocket
      this.paymentGateway?.emitPaymentSuccess({
        orderCode: updatedOrder.orderCode,
        orderId: updatedOrder.id,
        amount: Number(updatedOrder.total),
        paymentStatus: PaymentStatusEnum.Paid,
        transactionDate: payload.transactionDate,
        gateway: payload.gateway,
      })

      return {
        success: true,
        message: 'Xác nhận thanh toán tự động SePay thành công!',
        orderCode: updatedOrder.orderCode,
        status: String(updatedOrder.status),
        payment: String(updatedOrder.payment),
        total: Number(updatedOrder.total),
      }
    } catch (error: unknown) {
      await queryRunner.rollbackTransaction()
      const errObj = error as { code?: string; message?: string }
      if (errObj?.code === '23505' && referenceCode) {
        this.logger.warn(
          `SePay Webhook concurrent duplicate referenceCode: ${referenceCode}`,
        )
        return {
          success: true,
          message: 'Giao dịch đã được xử lý trước đó (Idempotency duplicate)',
          orderCode: primaryOrderCode,
        }
      }
      this.logger.error('Lỗi khi xử lý SePay Webhook:', error)
      return {
        success: false,
        message: 'Lỗi khi xử lý SePay Webhook',
        error: errObj?.message || 'Unknown error',
      }
    } finally {
      await queryRunner.release()
    }
  }
}
