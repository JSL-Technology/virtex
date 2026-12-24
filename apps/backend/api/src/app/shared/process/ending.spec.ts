import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { runExclusively } from '../scheduling/exclusive-job';
import { countRequests, finishWhatIsInHand, processIsEnding, resetEndingForTests } from './ending';

/** A replica that is taken away answers what it was asked, and finishes the job it is running. */
@Controller()
class SlowController {
  @Get('slow')
  async slow() {
    await new Promise((resolve) => setTimeout(resolve, 400));
    return { charged: true };
  }
}
@Module({ controllers: [SlowController] })
class SlowModule {}

describe('ending a process', () => {
  let app: NestFastifyApplication;
  let url: string;
  let openRequests: () => number;

  beforeEach(async () => {
    resetEndingForTests();
    app = await NestFactory.create<NestFastifyApplication>(SlowModule, new FastifyAdapter(), { logger: false });
    openRequests = countRequests(app);
    await app.listen(0, '127.0.0.1');
    url = await app.getUrl();
  });
  afterEach(async () => {
    await app.close();
    resetEndingForTests();
  });
  const underWay = async () => {
    while (openRequests() === 0) await new Promise((resolve) => setTimeout(resolve, 5));
  };

  it('answers the request it was given before it was asked to end', async () => {
    const answer = fetch(`${url}/slow`);
    await underWay();
    await expect(finishWhatIsInHand(openRequests, 5000)).resolves.toBe(true);
    await expect((await answer).json()).resolves.toEqual({ charged: true });
    expect(openRequests()).toBe(0);
  });

  it('finishes the scheduled job it is running and starts no other', async () => {
    let finished = false;
    void runExclusively('qa-ending', async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      finished = true;
    });
    await expect(finishWhatIsInHand(openRequests, 5000)).resolves.toBe(true);
    expect(finished).toBe(true);
    expect(processIsEnding()).toBe(true);
    const other = jest.fn();
    await runExclusively('qa-ending-other', other);
    expect(other).not.toHaveBeenCalled();
  });

  it('does not wait for a client that went away, nor past the limit', async () => {
    const gone = new AbortController();
    const abandoned = fetch(`${url}/slow`, { signal: gone.signal }).catch(() => undefined);
    await underWay();
    gone.abort();
    await abandoned;
    await expect(finishWhatIsInHand(openRequests, 200)).resolves.toBe(true);

    void runExclusively('qa-never-ends', () => new Promise(() => undefined));
    // Already ending, so that one never started: a job that began before is what takes the limit.
    resetEndingForTests();
    void runExclusively('qa-never-ends', () => new Promise(() => undefined));
    await expect(finishWhatIsInHand(openRequests, 200)).resolves.toBe(false);
  });
});
