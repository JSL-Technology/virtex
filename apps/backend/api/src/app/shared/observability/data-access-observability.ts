import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { observePool } from './data-access-metrics';

/** Puts the application's pool on `/metrics` (`db_pool_connections`), once the data source exists. */
@Injectable()
export class DataAccessObservability implements OnModuleInit {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  onModuleInit(): void {
    observePool(this.dataSource);
  }
}
