import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NumberSeries } from './entities/number-series.entity';
import { NumberSeriesCounter } from './entities/number-series-counter.entity';
import { NumberSeriesController } from './number-series.controller';
import { NumberSeriesService } from './number-series.service';
import { DocumentNumbering } from '../../contracts/document-numbering/document-numbering.contract';

/**
 * The numbering of every internal document (ARQ-04). Other modules number through the
 * `DocumentNumbering` contract this module binds; the service itself is for Settings.
 */
@Module({
  imports: [TypeOrmModule.forFeature([NumberSeries, NumberSeriesCounter])],
  controllers: [NumberSeriesController],
  providers: [NumberSeriesService, { provide: DocumentNumbering, useExisting: NumberSeriesService }],
  exports: [NumberSeriesService, DocumentNumbering],
})
export class NumberSeriesModule {}
