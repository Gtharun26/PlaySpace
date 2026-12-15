import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import type { RequestWithCorrelation } from '../middleware/correlation-id.middleware';

export interface SuccessEnvelope<T> {
  success: true;
  data: T;
  meta: {
    timestamp: string;
    correlationId?: string;
  };
}

/**
 * Wraps JSON responses in the standard PLAYSPACE `/api/v1` success envelope.
 * Leaves `204 No Content` responses empty without a body.
 */
@Injectable()
export class ResponseEnvelopeInterceptor<T>
  implements NestInterceptor<T, SuccessEnvelope<T> | T | void>
{
  intercept(
    context: ExecutionContext,
    next: CallHandler<T>,
  ): Observable<SuccessEnvelope<T> | T | void> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const http = context.switchToHttp();
    const req = http.getRequest<RequestWithCorrelation>();
    const res = http.getResponse<{ statusCode?: number }>();

    return next.handle().pipe(
      map((data) => {
        if (res.statusCode === 204) {
          return undefined;
        }
        return {
          success: true,
          data,
          meta: {
            timestamp: new Date().toISOString(),
            correlationId: req.correlationId,
          },
        };
      }),
    );
  }
}
