import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  SetMetadata,
} from '@nestjs/common'
import { ApiProperty } from '@nestjs/swagger'

import { Request } from 'express'
import { Observable } from 'rxjs'
import { map } from 'rxjs/operators'

export const SKIP_RESPONSE_WRAP_KEY = 'SKIP_RESPONSE_WRAP_KEY'

/**
 * Skips ResponseInterceptor wrapping so endpoints like external webhooks
 * can return their raw JSON payload at the root level.
 */
export function SkipResponseWrap() {
  return SetMetadata(SKIP_RESPONSE_WRAP_KEY, true)
}

export class ResponseFormat<T> {
  @ApiProperty()
  isArray!: boolean
  @ApiProperty()
  path!: string
  @ApiProperty()
  duration!: string
  @ApiProperty()
  method!: string

  data!: T
}

@Injectable()
export class ResponseInterceptor<T>
  implements NestInterceptor<T, ResponseFormat<T> | T>
{
  private shouldSkipWrap(context: ExecutionContext): boolean {
    const handler =
      typeof context.getHandler === 'function'
        ? context.getHandler()
        : undefined
    const targetClass =
      typeof context.getClass === 'function' ? context.getClass() : undefined

    return Boolean(
      (handler && Reflect.getMetadata(SKIP_RESPONSE_WRAP_KEY, handler)) ||
        (targetClass &&
          Reflect.getMetadata(SKIP_RESPONSE_WRAP_KEY, targetClass)),
    )
  }

  intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Observable<ResponseFormat<T> | T> {
    if (this.shouldSkipWrap(context)) {
      return next.handle()
    }

    const now = Date.now()
    const httpContext = context.switchToHttp()
    const request = httpContext.getRequest<Request>()

    return next.handle().pipe(
      map((data: T) => ({
        data,
        isArray: Array.isArray(data),
        path: request.path,
        duration: `${Date.now() - now}ms`,
        method: request.method,
      })),
    )
  }
}
