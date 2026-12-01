import { Inject, Injectable } from '@nestjs/common'

import { BookstoreOrderItemEntity } from '@domain/entities/bookstore-order.entity'
import {
  BOOKSTORE_ORDER_REPOSITORY,
  IBookstoreOrderRepositoryInterface,
} from '@domain/repositories/bookstore-order.repository.interface'

export interface CheckDuplicateOrderItemInput {
  bookId?: number | string | null
  title?: string
  bookTitle?: string
  quantity?: number
  price?: number
}

export interface CheckDuplicateOrderInput {
  customerPhone: string
  items?: CheckDuplicateOrderItemInput[]
  total?: number
  windowHours?: number
}

export interface DuplicateOrderMatch {
  id: number
  orderCode: string
  customerName: string
  customerPhone: string
  customerAddress: string
  total: number
  status: string
  payment: string
  shippingMethod: string
  trackingCode?: string
  items: BookstoreOrderItemEntity[]
  createdAt?: Date
  matchType: 'EXACT' | 'PHONE_ONLY'
  reason: string
}

export interface CheckDuplicateOrderResult {
  hasDuplicate: boolean
  matchLevel: 'EXACT' | 'PHONE_ONLY' | 'NONE'
  matchedOrders: DuplicateOrderMatch[]
}

function normalizeVnText(str: string): string {
  return (str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function buildPhoneVariants(rawPhone: string): string[] {
  const trimmed = (rawPhone || '').trim()
  if (!trimmed) return []

  const digits = trimmed.replace(/\D/g, '')
  const variants = new Set<string>([trimmed])

  if (digits.length >= 9) {
    let local = digits
    if (digits.startsWith('84') && digits.length >= 11) {
      local = `0${digits.slice(2)}`
    } else if (!digits.startsWith('0') && digits.length === 9) {
      local = `0${digits}`
    }

    variants.add(local)
    if (local.startsWith('0') && local.length === 10) {
      variants.add(`84${local.slice(1)}`)
      variants.add(`+84${local.slice(1)}`)
    }
  }

  return Array.from(variants)
}

interface NormalizedOrderItem {
  bookId: number
  title: string
  quantity: number
}

function normalizeItems(
  items: CheckDuplicateOrderItemInput[] = [],
): NormalizedOrderItem[] {
  const aggregated = new Map<string, NormalizedOrderItem>()

  for (const item of items) {
    const rawId = Number(item.bookId)
    const bookId = Number.isFinite(rawId) && rawId > 0 ? Math.trunc(rawId) : 0
    const title = normalizeVnText(item.title || item.bookTitle || '')
    const quantity = Math.max(1, Math.round(Number(item.quantity) || 1))
    if (!bookId && !title) continue

    const key = bookId > 0 ? `id:${bookId}` : `title:${title}`
    const existing = aggregated.get(key)
    if (existing) {
      existing.quantity += quantity
    } else {
      aggregated.set(key, { bookId, title, quantity })
    }
  }

  return Array.from(aggregated.values()).sort((a, b) =>
    `${a.bookId}:${a.title}`.localeCompare(`${b.bookId}:${b.title}`),
  )
}

function areItemListsEquivalent(
  incoming: NormalizedOrderItem[],
  existing: NormalizedOrderItem[],
): boolean {
  if (incoming.length === 0 || existing.length === 0) return false
  if (incoming.length !== existing.length) return false

  const used = new Set<number>()
  for (const inc of incoming) {
    const matchIdx = existing.findIndex((ex, idx) => {
      if (used.has(idx)) return false
      if (ex.quantity !== inc.quantity) return false
      if (inc.bookId > 0 && ex.bookId > 0) {
        return inc.bookId === ex.bookId
      }
      if (inc.title && ex.title) {
        return (
          inc.title === ex.title ||
          inc.title.includes(ex.title) ||
          ex.title.includes(inc.title)
        )
      }
      return false
    })
    if (matchIdx === -1) return false
    used.add(matchIdx)
  }

  return true
}

function hasAnyOverlappingItem(
  incoming: NormalizedOrderItem[],
  existing: NormalizedOrderItem[],
): boolean {
  return incoming.some((inc) =>
    existing.some((ex) => {
      if (inc.bookId > 0 && ex.bookId > 0 && inc.bookId === ex.bookId) {
        return true
      }
      return Boolean(
        inc.title &&
          ex.title &&
          (inc.title === ex.title ||
            inc.title.includes(ex.title) ||
            ex.title.includes(inc.title)),
      )
    }),
  )
}

@Injectable()
export class CheckDuplicateOrderUseCase {
  constructor(
    @Inject(BOOKSTORE_ORDER_REPOSITORY)
    private readonly orderRepository: IBookstoreOrderRepositoryInterface,
  ) {}

  async execute(
    input: CheckDuplicateOrderInput,
  ): Promise<CheckDuplicateOrderResult> {
    const phoneVariants = buildPhoneVariants(input.customerPhone)
    if (phoneVariants.length === 0) {
      return {
        hasDuplicate: false,
        matchLevel: 'NONE',
        matchedOrders: [],
      }
    }

    const windowHours = Math.min(
      168,
      Math.max(1, Math.round(Number(input.windowHours) || 48)),
    )
    const since = new Date(Date.now() - windowHours * 60 * 60 * 1000)

    const recentOrders = await this.orderRepository.findRecentOrdersByPhone(
      phoneVariants,
      since,
    )

    if (!recentOrders || recentOrders.length === 0) {
      return {
        hasDuplicate: false,
        matchLevel: 'NONE',
        matchedOrders: [],
      }
    }

    const incomingItems = normalizeItems(input.items)
    const incomingTotal = Number(input.total || 0)

    const matchedOrders: DuplicateOrderMatch[] = recentOrders.map((order) => {
      const existingItems = normalizeItems(order.items || [])
      const existingTotal = Number(order.total || 0)
      const sameItems = areItemListsEquivalent(incomingItems, existingItems)
      const sameTotal =
        incomingTotal > 0 &&
        existingTotal > 0 &&
        Math.abs(existingTotal - incomingTotal) < 1000
      const overlappingItems = hasAnyOverlappingItem(
        incomingItems,
        existingItems,
      )

      const isExact =
        sameItems ||
        (sameTotal && (overlappingItems || incomingItems.length === 0))

      const createdAtStr = order.createdAt
        ? new Date(order.createdAt).toLocaleString('vi-VN')
        : 'gần đây'

      const reason = isExact
        ? `Trùng SĐT và sản phẩm/giá trị với đơn ${order.orderCode} (tạo lúc ${createdAtStr})`
        : `SĐT này đã có đơn ${order.orderCode} (${Number(order.total || 0).toLocaleString('vi-VN')}đ) trong ${windowHours}h gần đây`

      return {
        id: order.id,
        orderCode: order.orderCode,
        customerName: order.customerName,
        customerPhone: order.customerPhone,
        customerAddress: order.customerAddress,
        total: Number(order.total || 0),
        status: String(order.status),
        payment: String(order.payment),
        shippingMethod: order.shippingMethod,
        trackingCode: order.trackingCode,
        items: order.items || [],
        createdAt: order.createdAt,
        matchType: isExact ? 'EXACT' : 'PHONE_ONLY',
        reason,
      }
    })

    matchedOrders.sort((a, b) => {
      if (a.matchType !== b.matchType) {
        return a.matchType === 'EXACT' ? -1 : 1
      }
      const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0
      const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0
      return timeB - timeA
    })

    const hasExact = matchedOrders.some((m) => m.matchType === 'EXACT')

    return {
      hasDuplicate: matchedOrders.length > 0,
      matchLevel: hasExact ? 'EXACT' : 'PHONE_ONLY',
      matchedOrders,
    }
  }
}
