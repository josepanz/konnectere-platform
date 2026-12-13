import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { DataChangePage, RecordHistory, VerifyResult } from '@josepanz/konnectere-contracts';
import { Public } from '../session.guard.js';
import { ServiceAuthGuard } from '../service-auth.guard.js';
import { DataAuditService } from './data-audit.service.js';

export interface DataAuditQuery {
  table?: string;
  recordId?: string;
  actor?: string;
  traceId?: string;
  from?: string;
  to?: string;
  before?: string;
  limit?: string;
}

export interface VerifyBody {
  table?: string;
  recordId?: string;
  fromSeq?: number;
}

function date(value: string | undefined, name: string): Date | undefined {
  if (value === undefined || value === '') return undefined;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new BadRequestException(`${name} inválido`);
  return parsed;
}

function integer(value: string | undefined, name: string): number | undefined {
  if (value === undefined || value === '') return undefined;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0)
    throw new BadRequestException(`${name} inválido`);
  return parsed;
}

async function bad<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof RangeError) throw new BadRequestException(error.message);
    throw error;
  }
}

/**
 * Endpoints internos estándar de la auditoría de datos (M2M con `X-Api-Key`, como el resto de
 * `/internal/*`). Los consume admin-bff; no se exponen al browser. Requiere `SessionModule` (global).
 */
@Controller('internal/data-audit')
@Public()
@UseGuards(ServiceAuthGuard)
export class DataAuditController {
  constructor(private readonly service: DataAuditService) {}

  @Get()
  list(@Query() query: DataAuditQuery): Promise<DataChangePage> {
    return bad(() =>
      this.service.list({
        table: query.table,
        recordId: query.recordId,
        actor: query.actor,
        traceId: query.traceId,
        from: date(query.from, 'from'),
        to: date(query.to, 'to'),
        before: integer(query.before, 'before'),
        limit: integer(query.limit, 'limit'),
      }),
    );
  }

  @Get('records/:table/:id/history')
  history(@Param('table') table: string, @Param('id') id: string): Promise<RecordHistory> {
    return bad(() => this.service.history(table, id));
  }

  @Post('verify')
  verify(@Body() body: VerifyBody | undefined): Promise<VerifyResult> {
    const { table, recordId, fromSeq } = body ?? {};
    return bad(() => this.service.verify({ table, recordId, fromSeq }));
  }
}
