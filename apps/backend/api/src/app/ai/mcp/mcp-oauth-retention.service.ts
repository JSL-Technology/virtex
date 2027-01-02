import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ExclusiveJob } from '../../shared/scheduling/exclusive-job';
import { McpOAuthService } from './mcp-oauth.service';

/**
 * Removes what the agents' authorisations no longer need.
 *
 * Nothing removed a code or a token once it lapsed. A code serves for one minute and its row kept
 * the person, the company and the agent's address for good; every authorisation ever given stayed,
 * long after its last token expired. What has lost its purpose goes, and the personal data with it
 * (GDPR Art. 5(1)(e), LGPD Art. 16, Ley 172-13):
 *
 *   - a code an hour after it lapsed, used or not (the hour keeps the "expired" answer for an agent
 *     that comes back late);
 *   - an authorisation a day after its last token lapsed. While any token of it lives, its spent
 *     refresh tokens stay: they are what detects a reuse.
 */
@Injectable()
export class McpOAuthRetentionService {
  private readonly logger = new Logger(McpOAuthRetentionService.name);

  constructor(private readonly oauth: McpOAuthService) {}

  @Cron(CronExpression.EVERY_HOUR)
  @ExclusiveJob('ai.mcp-oauth-retention')
  async purgeExpired(): Promise<void> {
    const codes = await this.oauth.purgeExpiredCodes();
    const tokens = await this.oauth.purgeExpiredTokens();
    if (codes > 0 || tokens > 0) {
      this.logger.log({ event: 'mcp_oauth_purged', codes, tokens }, `Purged ${codes} MCP code(s) and ${tokens} MCP token(s).`);
    }
  }
}
