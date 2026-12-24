import { Controller, Get, Header, Injectable, INestApplication, NotFoundException } from '@nestjs/common';
import { ApiExcludeController, OpenAPIObject } from '@nestjs/swagger';
import { Public } from '../../security/decorators/public.decorator';
import { InModule } from '../../shared/product-scope/product-scope';
import { buildPublicApiDocument } from './public-api-document';

/** The contract of the application that is running, built once, the first time it is asked for. */
@Injectable()
export class PublicApiContract {
  private application: INestApplication | null = null;
  private document: OpenAPIObject | null = null;

  /** Given by whoever creates the application: the contract is read off its routes, which no provider can reach by injection. */
  serve(application: INestApplication): void {
    this.application = application;
  }

  read(): OpenAPIObject {
    if (!this.application) throw new NotFoundException();
    return (this.document ??= buildPublicApiDocument(this.application));
  }
}

/** The published contract. Without a key: it says how to use one, and nothing about any company. */
@ApiExcludeController()
@InModule('configuracion')
@Controller('public/openapi.json')
export class OpenApiController {
  constructor(private readonly contract: PublicApiContract) {}

  @Get()
  @Public()
  @Header('Cache-Control', 'public, max-age=300')
  read(): OpenAPIObject {
    return this.contract.read();
  }
}
