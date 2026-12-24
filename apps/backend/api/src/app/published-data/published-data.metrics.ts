import { Gauge, register } from 'prom-client';

/**
 * What must be known of the legal data without opening the console. They describe the deployment,
 * not a process: the job that measures them publishes them through `ClusterGauges`.
 */
export const PUBLISHED_DATA_GAUGES = {
  daysLeft: 'published_data_days_left',
  waiting: 'published_data_versions_waiting',
  unread: 'published_data_sources_unread',
  changed: 'published_data_sources_changed',
  behind: 'published_data_companies_behind',
} as const;

function gauge(name: string, help: string): void {
  if (!register.getSingleMetric(name)) new Gauge({ name, help, labelNames: ['dataset'] });
}

gauge(PUBLISHED_DATA_GAUGES.daysLeft, 'Days until a dataset of legal data stops having an answer; negative once it did');
gauge(PUBLISHED_DATA_GAUGES.waiting, 'Versions of a dataset waiting for a person: drafts to take and proposals to decide');
gauge(PUBLISHED_DATA_GAUGES.unread, 'Official pages of a dataset the platform could not read the last time');
gauge(PUBLISHED_DATA_GAUGES.changed, 'Official pages of a dataset with something new nobody has looked at');
gauge(PUBLISHED_DATA_GAUGES.behind, 'Companies the version in force has not reached after the last attempt');
