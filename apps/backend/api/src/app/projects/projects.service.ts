import { Injectable } from '@nestjs/common';
import { Repository } from 'typeorm';
import { Project } from './entities/project.entity';
import { ProjectTask } from './entities/project-task.entity';
import { Timesheet } from './entities/timesheet.entity';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import { CreateProjectTaskDto } from './dto/create-project-task.dto';
import { UpdateProjectTaskDto } from './dto/update-project-task.dto';
import { CreateTimesheetDto } from './dto/create-timesheet.dto';
import { UpdateTimesheetDto } from './dto/update-timesheet.dto';
import { NotFoundError } from '../i18n/localized.exception';
import { assertNotInUse } from '../common/database/dependents';
import { Page, resolvePaging, toPage } from '../common/pagination';
import { assertTenantMember, assertTenantOwns } from '../shared/tenancy/tenant-ownership';
import { InjectTenantRepository } from '../shared/tenancy/tenant-unit-of-work';

/**
 * Projects, their tasks and timesheets.
 *
 * Declared as entities with no service and no controller. This is the tenant-scoped register.
 * Every query is scoped by `organizationId`; a timesheet records the authenticated user as its
 * author rather than trusting the body.
 */
@Injectable()
export class ProjectsService {
  constructor(
    @InjectTenantRepository(Project)
    private readonly projectRepository: Repository<Project>,
    @InjectTenantRepository(ProjectTask)
    private readonly taskRepository: Repository<ProjectTask>,
    @InjectTenantRepository(Timesheet)
    private readonly timesheetRepository: Repository<Timesheet>,
  ) {}

  // ── Projects ─────────────────────────────────────────────────────────────────

  async findAllProjects(
    organizationId: string,
    query: { page?: number; pageSize?: number } = {},
  ): Promise<Page<Project>> {
    const paging = resolvePaging(query.page, query.pageSize);
    const [rows, total] = await this.projectRepository.findAndCount({
      where: { organizationId },
      order: { createdAt: 'DESC' },
      skip: paging.skip,
      take: paging.take,
    });
    return toPage(rows, total, paging);
  }

  async findOneProject(id: string, organizationId: string): Promise<Project> {
    const project = await this.projectRepository.findOne({
      where: { id, organizationId },
    });
    if (!project) {
      throw new NotFoundError('projects.project_not_found', { id });
    }
    return project;
  }

  async createProject(dto: CreateProjectDto, organizationId: string): Promise<Project> {
    await this.assertCustomer(dto.customerId, organizationId);
    const project = this.projectRepository.create({ ...dto, organizationId });
    return this.projectRepository.save(project);
  }

  async updateProject(
    id: string,
    dto: UpdateProjectDto,
    organizationId: string,
  ): Promise<Project> {
    const project = await this.findOneProject(id, organizationId);
    if (dto.customerId !== undefined) await this.assertCustomer(dto.customerId, organizationId);
    return this.projectRepository.save(this.projectRepository.merge(project, dto));
  }

  /**
   * A project with booked time is closed, not deleted: the hours are cost, and often billing,
   * that have to keep pointing at the project they were spent on.
   */
  async removeProject(id: string, organizationId: string): Promise<void> {
    await this.findOneProject(id, organizationId);
    await this.projectRepository.manager.transaction(async (manager) => {
      await assertNotInUse(manager, 'projects', id, 'projects.project_in_use_close_instead');
      await manager.delete(Project, { id, organizationId });
    });
  }

  // ── Tasks ────────────────────────────────────────────────────────────────────

  async findTasks(organizationId: string, projectId?: string): Promise<ProjectTask[]> {
    return this.taskRepository.find({
      where: { organizationId, ...(projectId ? { projectId } : {}) },
      order: { dueDate: 'ASC' },
    });
  }

  async findOneTask(id: string, organizationId: string): Promise<ProjectTask> {
    const task = await this.taskRepository.findOne({ where: { id, organizationId } });
    if (!task) {
      throw new NotFoundError('projects.task_not_found', { id });
    }
    return task;
  }

  async createTask(dto: CreateProjectTaskDto, organizationId: string): Promise<ProjectTask> {
    // The task's project must belong to the same tenant, or a task could be attached across the
    // boundary. `findOneProject` throws if it does not.
    await this.findOneProject(dto.projectId, organizationId);
    await this.assertAssignee(dto.assignedToUserId, organizationId);
    const task = this.taskRepository.create({ ...dto, organizationId });
    return this.taskRepository.save(task);
  }

  async updateTask(
    id: string,
    dto: UpdateProjectTaskDto,
    organizationId: string,
  ): Promise<ProjectTask> {
    const task = await this.findOneTask(id, organizationId);
    if (dto.projectId) await this.findOneProject(dto.projectId, organizationId);
    if (dto.assignedToUserId !== undefined) await this.assertAssignee(dto.assignedToUserId, organizationId);
    return this.taskRepository.save(this.taskRepository.merge(task, dto));
  }

  async removeTask(id: string, organizationId: string): Promise<void> {
    await this.findOneTask(id, organizationId);
    await this.taskRepository.manager.transaction(async (manager) => {
      await assertNotInUse(manager, 'project_tasks', id, 'projects.task_in_use');
      await manager.delete(ProjectTask, { id, organizationId });
    });
  }

  // ── Timesheets ───────────────────────────────────────────────────────────────

  async findTimesheets(organizationId: string, projectId?: string): Promise<Timesheet[]> {
    return this.timesheetRepository.find({
      where: { organizationId, ...(projectId ? { projectId } : {}) },
      order: { date: 'DESC' },
    });
  }

  async findOneTimesheet(id: string, organizationId: string): Promise<Timesheet> {
    const timesheet = await this.timesheetRepository.findOne({
      where: { id, organizationId },
    });
    if (!timesheet) {
      throw new NotFoundError('projects.timesheet_not_found', { id });
    }
    return timesheet;
  }

  async createTimesheet(
    dto: CreateTimesheetDto,
    organizationId: string,
    userId: string,
  ): Promise<Timesheet> {
    await this.findOneProject(dto.projectId, organizationId);
    await this.assertTaskOfProject(dto.taskId, dto.projectId, organizationId);
    const timesheet = this.timesheetRepository.create({ ...dto, organizationId, userId });
    return this.timesheetRepository.save(timesheet);
  }

  async updateTimesheet(
    id: string,
    dto: UpdateTimesheetDto,
    organizationId: string,
  ): Promise<Timesheet> {
    const timesheet = await this.findOneTimesheet(id, organizationId);
    if (dto.projectId) await this.findOneProject(dto.projectId, organizationId);
    if (dto.taskId !== undefined) {
      await this.assertTaskOfProject(dto.taskId, dto.projectId ?? timesheet.projectId, organizationId);
    }
    return this.timesheetRepository.save(
      this.timesheetRepository.merge(timesheet, dto),
    );
  }

  async removeTimesheet(id: string, organizationId: string): Promise<void> {
    await this.findOneTimesheet(id, organizationId);
    await this.timesheetRepository.delete({ id, organizationId });
  }

  // ── References (audit 2026-10-31, PRJ-01) ──────────────────────────────────

  /** The customer is asked of the table by id, not through the customers module's entity. */
  private async assertCustomer(customerId: string | null | undefined, organizationId: string): Promise<void> {
    if (!customerId) return;
    const [row] = await this.projectRepository.manager.query(
      'SELECT EXISTS (SELECT 1 FROM customers WHERE id = $1 AND organization_id = $2) AS found',
      [customerId, organizationId],
    );
    if (!row?.found) throw new NotFoundError('projects.customer_not_found', { id: customerId });
  }

  private assertAssignee(userId: string | null | undefined, organizationId: string): Promise<void> {
    return assertTenantMember(this.taskRepository.manager, userId, organizationId, {
      errorKey: 'projects.assignee_not_member',
      field: 'assignedToUserId',
    });
  }

  /** A timesheet's task must be one of the same project's tasks, in this tenant. */
  private async assertTaskOfProject(
    taskId: string | null | undefined,
    projectId: string,
    organizationId: string,
  ): Promise<void> {
    if (!taskId) return;
    await assertTenantOwns(this.taskRepository.manager, ProjectTask, taskId, organizationId, { field: 'taskId' });
    const task = await this.taskRepository.findOne({ where: { id: taskId, organizationId } });
    if (task && task.projectId !== projectId) {
      throw new NotFoundError('projects.task_not_found', { id: taskId });
    }
  }
}
