import { Controller, Get, Module, ServiceUnavailableException } from '@nestjs/common';

@Controller('health')
class HealthController {
  private cached: { until: number; unavailable: string[] } | null = null;
  private inFlight: Promise<string[]> | null = null;
  private readonly services = {
    auth: process.env.AUTH_SERVICE_URL ?? 'http://localhost:3004',
    catalog: process.env.CATALOG_SERVICE_URL ?? 'http://localhost:3001',
    inventory: process.env.INVENTORY_SERVICE_URL ?? 'http://localhost:3002',
    sales: process.env.SALES_SERVICE_URL ?? 'http://localhost:3003',
  };

  @Get('live')
  live(): { status: string } {
    return { status: 'ok' };
  }

  @Get('ready')
  async ready(): Promise<{ status: string }> {
    // Single-flight + short cache so probe storms cannot queue DB checks
    // on downstream 2-client pools. Failures cache only 2s.
    if (this.cached && Date.now() < this.cached.until) {
      if (this.cached.unavailable.length > 0) {
        throw new ServiceUnavailableException({ status: 'not_ready', unavailable: this.cached.unavailable });
      }
      return { status: 'ready' };
    }
    if (!this.inFlight) {
      this.inFlight = (async () => {
    const checks = await Promise.all(
      Object.entries(this.services).map(async ([name, url]) => {
        try {
          const response = await fetch(new URL('/health/ready', url), { signal: AbortSignal.timeout(4000) });
          return [name, response.ok] as const;
        } catch {
          return [name, false] as const;
        }
      }),
    );

    const unavailable = checks.filter(([, isReady]) => !isReady).map(([name]) => name);
    this.cached = { until: Date.now() + (unavailable.length > 0 ? 2000 : 5000), unavailable };
    return unavailable;
      })().finally(() => { this.inFlight = null; });
    }
    const unavailable = await this.inFlight;
    if (unavailable.length > 0) {
      throw new ServiceUnavailableException({ status: 'not_ready', unavailable });
    }

    return { status: 'ready' };
  }
}

@Module({
  controllers: [HealthController],
})
export class AppModule {}
