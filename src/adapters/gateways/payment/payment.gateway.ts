import { Inject, Injectable, Logger, Optional } from '@nestjs/common'
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets'

import { Server, Socket } from 'socket.io'

import { IJwtService, JWT_SERVICE } from '@domain/services/jwt.interface'
import {
  IPaymentGateway,
  IPaymentSuccessPayload,
} from '@domain/services/payment-gateway.interface'

export type PaymentSuccessEventPayload = IPaymentSuccessPayload

const AUTHENTICATED_PAYMENTS_ROOM = 'authenticated_payments'

@WebSocketGateway({
  cors: {
    origin: true,
    credentials: true,
  },
})
@Injectable()
export class PaymentGateway
  implements OnGatewayConnection, OnGatewayDisconnect, IPaymentGateway
{
  @WebSocketServer()
  server!: Server

  private readonly logger = new Logger(PaymentGateway.name)

  constructor(
    @Optional()
    @Inject(JWT_SERVICE)
    private readonly jwtService?: IJwtService,
  ) {}

  private extractSocketToken(client: Socket): string | undefined {
    const authToken = client.handshake?.auth?.token
    if (typeof authToken === 'string' && authToken.trim()) {
      return authToken.replace(/^Bearer\s+/i, '').trim()
    }

    const authHeader = client.handshake?.headers?.authorization
    if (typeof authHeader === 'string' && authHeader.trim()) {
      return authHeader.replace(/^Bearer\s+/i, '').trim()
    }

    const cookieHeader = client.handshake?.headers?.cookie
    if (typeof cookieHeader === 'string' && cookieHeader) {
      const match = cookieHeader.match(/(?:^|;\s*)access_token=([^;]+)/)
      if (match?.[1]) {
        return decodeURIComponent(match[1].trim())
      }
    }

    return undefined
  }

  async handleConnection(client: Socket) {
    this.logger.log(`Client connected to PaymentGateway: ${client.id}`)
    const token = this.extractSocketToken(client)
    if (!token || !this.jwtService) return

    try {
      await this.jwtService.checkToken(token)
      await client.join(AUTHENTICATED_PAYMENTS_ROOM)
    } catch {
      // Public POS/checkout clients may connect without JWT to subscribe to a specific order room.
    }
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Client disconnected from PaymentGateway: ${client.id}`)
  }

  private getOrderRooms(orderCode: string): {
    primaryRoom: string
    allRooms: string[]
  } {
    const trimmed = orderCode.trim()
    const compact = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '')
    const primaryRoom = `order_${trimmed}`
    const allRooms = Array.from(
      new Set([primaryRoom, compact ? `order_${compact}` : ''].filter(Boolean)),
    )
    return { primaryRoom, allRooms }
  }

  @SubscribeMessage('subscribe_order')
  handleSubscribeOrder(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { orderCode: string },
  ) {
    const orderCode = data?.orderCode?.trim()
    if (orderCode) {
      const { primaryRoom, allRooms } = this.getOrderRooms(orderCode)
      void client.join(allRooms)
      this.logger.log(
        `Client ${client.id} joined room(s) ${allRooms.join(', ')}`,
      )
      return { status: 'subscribed', room: primaryRoom }
    }
  }

  @SubscribeMessage('unsubscribe_order')
  async handleUnsubscribeOrder(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { orderCode: string },
  ) {
    const orderCode = data?.orderCode?.trim()
    if (orderCode) {
      const { primaryRoom, allRooms } = this.getOrderRooms(orderCode)
      await Promise.all(allRooms.map((room) => client.leave(room)))
      this.logger.log(
        `Client ${client.id} left room(s) ${allRooms.join(', ')}`,
      )
      return { status: 'unsubscribed', room: primaryRoom }
    }
  }

  emitPaymentSuccess(payload: PaymentSuccessEventPayload) {
    if (!this.server) {
      this.logger.warn('WebSocket server is not initialized yet')
      return
    }

    const { allRooms } = this.getOrderRooms(payload.orderCode)

    this.server.to(allRooms).emit('payment_success', payload)

    this.server
      .to(AUTHENTICATED_PAYMENTS_ROOM)
      .emit('sepay_payment_received', payload)

    this.logger.log(
      `WebSocket broadcasted payment update for order ${payload.orderCode} (Amount: ${payload.amount})`,
    )
  }
}
