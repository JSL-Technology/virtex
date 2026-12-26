import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ExclusiveJob } from '../../shared/scheduling/exclusive-job';
import { McpOAuthService } from './mcp-oauth.service';

/**
 * Removes the agents' authorisation codes nobody will redeem.
 *
 * A code serves for one minute. Nothing removed it afterwards, used or not, and its row kept the
 * person, the company and the agent's address for good. An hour after it lapsed its purpose is gone,
 * and so must the personal data it holds (GDPR Art. 5(1)(e), LGPD Art. 16, Ley 172-13).
 */
@Injectable()
export class McpOAuthCodeRetentionService {
  private readonly logger = new Logger(McpOAuthCodeRetentionService.name);

  constructor(private readonly oauth: McpOAuthService) {}

  @Cron(CronExpression.EVERY_HOUR)
  @ExclusiveJob('ai.mcp-oauth-code-retention')
  async purgeExpired(): Promise<void> {
    const removed = await this.oauth.purgeExpiredCodes();
    if (removed > 0) {
      this.logger.log({ event: 'mcp_oauth_codes_purged', removed }, `Purged ${removed} expired MCP authorisation code(s).`);
    }
  }
}
