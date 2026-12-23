import { Gauge, register } from 'prom-client';

/**
 * What an operator must know of the taxpayer registry without opening its screen. They describe the
 * deployment, not a process: the upkeep job publishes them through `ClusterGauges`.
 */
export const REGISTRY_GAUGES = {
  age: 'taxpayer_registry_age_days',
  taxpayers: 'taxpayer_registry_taxpayers',
  waiting: 'taxpayer_registry_reviews_waiting',
  stuck: 'taxpayer_registry_loads_stuck',
} as const;

function gauge(name: string, help: string): void {
  if (!register.getSingleMetric(name)) new Gauge({ name, help, labelNames: ['country'] });
}

gauge(REGISTRY_GAUGES.age, 'Days since the authority wrote the registry of taxpayers in force, by market');
gauge(REGISTRY_GAUGES.taxpayers, 'Taxpayers in the registry in force, by market');
gauge(REGISTRY_GAUGES.waiting, 'Loads of the registry held until a second person decides, by market');
gauge(REGISTRY_GAUGES.stuck, 'Loads of the registry that have not moved for longer than one takes, by market');
