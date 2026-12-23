import { GeoController } from './geo.controller';
import { GeoService } from './geo.service';

describe('GeoController', () => {
  it('locates the address the proxies vouch for, not the one the header claims', () => {
    const service = { getLocation: jest.fn() };
    const controller = new GeoController(service as unknown as GeoService);
    controller.getLocation({ ip: '::ffff:203.0.113.7', headers: { 'x-forwarded-for': '198.51.100.99, 203.0.113.7' } } as never);
    expect(service.getLocation).toHaveBeenCalledWith('203.0.113.7');
  });
});
