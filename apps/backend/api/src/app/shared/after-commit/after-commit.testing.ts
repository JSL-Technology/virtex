import type { DataSource } from 'typeorm';
import { AfterCommitService } from './after-commit.service';

/** The one already listening to this connection's transactions, or a new one. */
export function afterCommitOf(dataSource: DataSource): AfterCommitService {
  const listening = dataSource.subscribers.find((subscriber) => subscriber instanceof AfterCommitService);
  if (listening) return listening as AfterCommitService;
  const service = new AfterCommitService(dataSource);
  service.onModuleInit();
  return service;
}
