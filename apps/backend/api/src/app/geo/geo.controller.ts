import { Controller, Get, Req } from '@nestjs/common';
import { GeoService } from './geo.service';
import type { HttpRequest as Request } from '../common/http/http.types';
import { Public } from '../security/decorators/public.decorator';
import { InModule } from '../shared/product-scope/product-scope';

@InModule('identidad')
@Controller('geo')
export class GeoController {
  constructor(private readonly geoService: GeoService) {}

  @Get('location')
  @Public()
  getLocation(@Req() req: Request) {
    // The address the proxies vouch for (`TRUST_PROXY`), not the header, which says whatever its
    // sender wrote. An IPv4 peer on an IPv6 socket comes as `::ffff:203.0.113.7`.
    const ip = (req.ip ?? '').replace(/^::ffff:/, '');
    return this.geoService.getLocation(ip);
  }
}
