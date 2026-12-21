import { Controller, Get } from '@nestjs/common';
import { Public } from '@konnectere/bff-kit';

/** Única ruta pública del BFF (probes de k8s). Nada de negocio es `@Public`. */
@Controller('health')
export class HealthController {
  @Public()
  @Get()
  check(): { status: 'ok' } {
    return { status: 'ok' };
  }
}
