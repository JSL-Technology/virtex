import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpTestingController } from '@angular/common/http/testing';

import { ActiveOrganizationService } from './active-organization.service';
import { BranchesService, MyBranches } from './branches.service';

/** The branches a person issues from: one question per company, however many pickers ask it (QA A-04). */
describe('BranchesService', () => {
  const company = signal<{ id: string } | null>(null);
  let http: HttpTestingController;
  let branches: BranchesService;

  const MINE = (request: { url: string }) => request.url.endsWith('/organizations/branches/mine');
  const of = (name: string): MyBranches => ({
    branches: [{ id: name, code: '001', name, isHeadquarters: true }],
    closed: [],
    defaultBranchId: null,
    restricted: false,
  });
  const appear = () => {
    branches.ensureMine();
    TestBed.tick();
  };

  beforeEach(() => {
    company.set({ id: 'o1' });
    TestBed.configureTestingModule({ providers: [{ provide: ActiveOrganizationService, useValue: { organization: company } }] });
    branches = TestBed.inject(BranchesService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    jest.restoreAllMocks();
  });

  it('asks once for all the pickers, before and after it answers', () => {
    appear();
    appear();
    http.expectOne(MINE).flush(of('Centro'));
    appear();
    expect([branches.hasBranches(), branches.label('Centro')]).toEqual([true, '001 · Centro']);
  });

  it('asks nothing until some picker shows them', () => {
    TestBed.tick();
    company.set({ id: 'o2' });
    TestBed.tick();
    http.expectNone(MINE);
  });

  it('waits for the company to be known', () => {
    company.set(null);
    appear();
    http.expectNone(MINE);
    company.set({ id: 'o1' });
    TestBed.tick();
    http.expectOne(MINE).flush(of('Centro'));
    expect(branches.hasBranches()).toBe(true);
  });

  it('never offers one company the branches of another, whichever answers first', () => {
    appear();
    const former = http.expectOne(MINE);
    company.set({ id: 'o2' });
    TestBed.tick();
    expect(former.cancelled).toBe(true);
    http.expectOne((request) => MINE(request)).flush(of('Norte'));
    company.set({ id: 'o3' });
    TestBed.tick();
    expect(branches.hasBranches()).toBe(false);
    http.expectOne(MINE).flush(of('Sur'));
    expect(branches.label('Norte')).toBeNull();
  });

  it('does not answer a refusal with more requests, and asks again after a pause', () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    appear();
    http.expectOne(MINE).flush(null, { status: 429, statusText: 'Too Many Requests' });
    appear();
    http.expectNone(MINE);
    expect(branches.hasBranches()).toBe(false);
    now.mockReturnValue(1_030_000);
    appear();
    http.expectOne(MINE).flush(of('Centro'));
    expect(branches.hasBranches()).toBe(true);
  });

  it('shows a new branch to the pickers already on screen', () => {
    appear();
    http.expectOne(MINE).flush(of('Centro'));
    branches.create({ code: '002', name: 'Norte' }).subscribe();
    http.expectOne((request) => request.method === 'POST').flush({});
    http.expectOne(MINE).flush(of('Norte'));
    expect(branches.label('Norte')).toBe('001 · Norte');
  });
});
