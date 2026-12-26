import { EntityManager, EntityTarget, FindOptionsWhere, ObjectLiteral } from 'typeorm';
import { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { User } from '../entities/user.entity/user.entity';
import { UserSecurity } from '../entities/user-security.entity';
import { Role } from '../../roles/entities/role.entity';

/**
 * Las dos únicas formas de escribir una identidad, y el motivo de que sean dos funciones y no un
 * `save`.
 *
 * ## El defecto que esto cierra
 *
 * `users` es GLOBAL: una persona tiene una identidad aunque trabaje para varias empresas, y sus
 * roles en todas ellas cuelgan de la misma relación `User.roles` (`user_roles`). Las lecturas
 * administrativas cargan esa relación FILTRADA a la empresa que administra — es lo correcto: una
 * empresa no debe ver los roles que la persona tiene en otra —.
 *
 * El problema aparece al guardar. Para una relación `ManyToMany`, TypeORM (0.3.x) recarga de la
 * base de datos TODOS los ids de la relación (`SubjectDatabaseEntityLoader`, sin filtro) y borra de
 * la tabla intermedia los que no estén en el array en memoria (`ManyToManySubjectBuilder`,
 * `removedJunctionEntityIds`). Con el array filtrado, un `save` de cualquier campo —el nombre, el
 * estado, el avatar de uno mismo— borraba los roles de la persona en TODAS las demás empresas.
 * Desde la empresa B se podía dejar sin administrador a la empresa A.
 *
 * `UsersService.remove` ya esquivaba el problema recargando los roles sin filtro; los otros siete
 * caminos no. Un invariante que depende de que cada llamador se acuerde es un invariante que
 * falla, así que ahora hay un sitio y `npm run verify:identity-writes` rechaza cualquier otro.
 */

/**
 * Guarda los atributos de una identidad, y los de su `security` si viene cargada, SIN tocar sus
 * roles.
 *
 * Escribe solo las columnas que difieren de lo guardado, con un UPDATE por fila que cuenta las filas
 * que cambió. Un `save` de TypeORM no sirve aquí, por dos motivos:
 *
 *   - sincroniza la relación `roles` (el defecto de arriba);
 *   - bajo las políticas de `users` (`UserRowSecurity1790201900000`), una fila que la unidad de
 *     trabajo ve pero no puede cambiar —un miembro de la empresa cuya casa es otra, la fila propia de
 *     una cuenta que no está activa— se queda como estaba, y el `save` responde como si la hubiera
 *     escrito. Probado en PostgreSQL: desde una empresa de la que la persona es miembro, el `save`
 *     de su nombre terminó sin error y el nombre guardado no cambió.
 *
 * La aplicación decide antes si puede escribir (`assertHomeOrganization`, `isHomeOrganization`). Una
 * escritura que la base de datos no admite de todos modos es un desacuerdo entre las dos, y se dice
 * como el invariante roto que es: no se da por hecha.
 */
export async function saveIdentity(manager: EntityManager, user: User): Promise<User> {
  await writeChangedColumns(manager, User, user);
  if (user.security) await writeChangedColumns(manager, UserSecurity, user.security);
  return user;
}

/**
 * Writes the columns of `entity` that differ from its row as this unit of work reads it, and fails
 * unless exactly that row changed. Its relations are not written; its update date is the database's.
 */
async function writeChangedColumns<T extends ObjectLiteral>(manager: EntityManager, target: EntityTarget<T>, entity: T): Promise<void> {
  const metadata = manager.connection.getMetadata(target);
  const key = metadata.getEntityIdMap(entity);
  if (!key) throw new Error(`An identity write names its row: a ${metadata.tableName} row without its key was given.`);
  const stored = await manager.findOne(target, { where: key as FindOptionsWhere<T> });
  if (!stored) {
    throw new Error(`The ${metadata.tableName} row ${JSON.stringify(key)} is not one this unit of work reads, and so not one it may write.`);
  }

  const changes: Record<string, unknown> = {};
  for (const column of metadata.columns) {
    if (column.isPrimary || column.isCreateDate || column.isUpdateDate || column.isVersion || column.isVirtual || column.isGenerated) continue;
    const next = column.getEntityValue(entity);
    if (next === undefined) continue;
    if (!sameStoredValue(column.getEntityValue(stored), next)) changes[column.propertyPath] = next;
  }
  if (Object.keys(changes).length === 0) return;

  // tenant-scope-guard-allow: la fila que esta unidad de trabajo acaba de leer, por su clave; la acotan las políticas de su tabla y se comprueba que cambió.
  const update = manager.createQueryBuilder().update(target).set(changes as QueryDeepPartialEntity<T>).where(key);
  const updateDate = metadata.updateDateColumn;
  if (updateDate) update.returning([updateDate.propertyPath]);
  const result = await update.execute();
  if (result.affected !== 1) {
    throw new Error(
      `The ${metadata.tableName} row ${JSON.stringify(key)} was read but not changed (${Object.keys(changes).join(', ')}): ` +
        `its policies do not let this unit of work change it, and the application believed they did.`,
    );
  }
  if (updateDate) {
    const [written] = result.raw as Array<Record<string, unknown>>;
    updateDate.setEntityValue(entity, written[updateDate.databaseName]);
  }
}

/** Whether two values of one column are the same value, as the column keeps them. */
function sameStoredValue(stored: unknown, next: unknown): boolean {
  if (stored === null || next === null) return stored === next;
  if (stored instanceof Date || next instanceof Date) return new Date(stored as Date).getTime() === new Date(next as Date).getTime();
  if (typeof stored === 'object' || typeof next === 'object') return canonical(stored) === canonical(next);
  return stored === next;
}

/** JSON with its keys sorted at every level: how `jsonb` compares two documents. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : inner,
  );
}

/**
 * Sustituye los roles de una persona EN UNA EMPRESA, sin mirar ni tocar los de las demás.
 *
 * Escribe la tabla intermedia directamente: primero lee qué roles de ESA empresa tiene hoy la
 * persona, y luego añade y retira exactamente la diferencia. Los roles de otras empresas y los de
 * plataforma (`organization_id` nulo) no entran en ninguna de las dos listas.
 *
 * Todos los roles pedidos tienen que ser de la empresa: un id de otra lanza, porque asignar desde B
 * un rol de A es exactamente la escritura cruzada que esto existe para impedir.
 */
export async function replaceRolesInOrganization(
  manager: EntityManager,
  userId: string,
  organizationId: string,
  roleIds: readonly string[],
): Promise<void> {
  const wanted = [...new Set(roleIds)];

  if (wanted.length) {
    const owned = await manager
      .getRepository(Role)
      .createQueryBuilder('role')
      .select('role.id', 'id')
      .where('role.id IN (:...ids)', { ids: wanted })
      .andWhere('role.organizationId = :organizationId', { organizationId })
      .getRawMany<{ id: string }>();
    if (owned.length !== wanted.length) {
      throw new Error(
        'replaceRolesInOrganization: every role must belong to the organization being administered',
      );
    }
  }

  const current = await manager
    .createQueryBuilder()
    .select('ur.role_id', 'roleId')
    .from('user_roles', 'ur')
    .innerJoin(Role, 'role', 'role.id = ur.role_id')
    .where('ur.user_id = :userId', { userId })
    .andWhere('role.organizationId = :organizationId', { organizationId })
    .getRawMany<{ roleId: string }>();

  const currentIds = current.map((row) => row.roleId);
  const toAdd = wanted.filter((id) => !currentIds.includes(id));
  const toRemove = currentIds.filter((id) => !wanted.includes(id));

  if (!toAdd.length && !toRemove.length) return;

  // tenant-scope-guard-allow: the join table for ONE user, and `toAdd`/`toRemove` were both
  // computed above from roles filtered to `organizationId`, so nothing outside it is touched.
  await manager
    .createQueryBuilder()
    .relation(User, 'roles')
    .of(userId)
    .addAndRemove(toAdd, toRemove);
}
