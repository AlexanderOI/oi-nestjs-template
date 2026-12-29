import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import type { Database } from '#/database';
import { AuditAction } from '#/modules/audit/audit-actions';
import { AuditService } from '#/modules/audit/audit.service';
import type { CompanyPermission } from '#/modules/authorization/permissions';
import { assertHolds } from '#/modules/role/utils/escalation';
import { RoleNameTakenError } from '#/modules/role/role.errors';
import {
  type Role,
  type RoleChanges,
  RoleRepository,
} from '#/modules/role/role.repository';
import { roleSnapshot } from '#/modules/role/utils/snapshot';

export interface RoleCaller {
  id: string;
  companyId: string;
  permissions: readonly CompanyPermission[];
}

const notFound = () => new NotFoundException('Role not found');

const nameTaken = () =>
  new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    message: 'A role with this name already exists',
    code: 'role_name_taken',
  });

const readonly = () =>
  new ForbiddenException({
    statusCode: 403,
    error: 'Forbidden',
    message: 'The Admin role cannot be changed or deleted',
    code: 'system_role_readonly',
  });

function mapNameTaken(error: unknown): never {
  if (error instanceof RoleNameTakenError) throw nameTaken();
  throw error;
}

@Injectable()
export class RoleService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly roleRepository: RoleRepository,
    private readonly auditService: AuditService,
  ) {}

  list(companyId: string): Promise<Role[]> {
    return this.roleRepository.list(companyId);
  }

  async findOne(companyId: string, roleId: string): Promise<Role> {
    const role = await this.roleRepository.findById(companyId, roleId);
    if (!role) throw notFound();

    return role;
  }

  async create(
    caller: RoleCaller,
    data: { name: string; description?: string; permissions: CompanyPermission[] },
  ): Promise<Role> {
    assertHolds(caller, data.permissions);
    const { companyId } = caller;

    const role = await this.db
      .transaction(async (tx) => {
        await this.roleRepository.lockCompany(companyId, tx);

        if (await this.roleRepository.nameTaken(companyId, data.name, null, tx)) {
          throw nameTaken();
        }

        const roleId = await this.roleRepository.create(
          companyId,
          { ...data, description: data.description ?? '' },
          tx,
        );

        return (await this.roleRepository.findById(companyId, roleId, tx))!;
      })
      .catch(mapNameTaken);

    this.auditService.record({
      action: AuditAction.CREATE_ROLE,
      userId: caller.id,
      companyId,
      entityId: role.id,
      after: roleSnapshot(role),
    });

    return role;
  }

  // The role row stays locked until commit, so concurrent edits and deletes
  // of one role run one after the other, each on the state the last left.
  async update(
    caller: RoleCaller,
    roleId: string,
    changes: RoleChanges,
  ): Promise<Role> {
    const { companyId } = caller;

    const { before, after } = await this.db
      .transaction(async (tx) => {
        if (changes.name !== undefined) {
          await this.roleRepository.lockCompany(companyId, tx);
        }

        const role = await this.roleRepository.lockForUpdate(companyId, roleId, tx);
        if (!role) throw notFound();
        if (role.isSystem) throw readonly();

        assertHolds(caller, role.permissions);
        if (changes.permissions) assertHolds(caller, changes.permissions);

        if (
          changes.name !== undefined &&
          (await this.roleRepository.nameTaken(companyId, changes.name, roleId, tx))
        ) {
          throw nameTaken();
        }

        await this.roleRepository.update(companyId, roleId, changes, tx);
        const updated = await this.roleRepository.findById(
          companyId,
          roleId,
          tx,
        );

        return { before: role, after: updated! };
      })
      .catch(mapNameTaken);

    this.auditService.record({
      action: AuditAction.UPDATE_ROLE,
      userId: caller.id,
      companyId,
      entityId: after.id,
      before: roleSnapshot(before),
      after: roleSnapshot(after),
    });

    return after;
  }

  async delete(caller: RoleCaller, roleId: string): Promise<void> {
    const { companyId } = caller;
    const deleted = await this.db.transaction(async (tx) => {
      const role = await this.roleRepository.lockForUpdate(companyId, roleId, tx);
      if (!role) throw notFound();
      if (role.isSystem) throw readonly();

      assertHolds(caller, role.permissions);

      await this.roleRepository.delete(companyId, roleId, tx);

      return role;
    });

    this.auditService.record({
      action: AuditAction.DELETE_ROLE,
      userId: caller.id,
      companyId,
      entityId: deleted.id,
      before: roleSnapshot(deleted),
    });
  }
}
