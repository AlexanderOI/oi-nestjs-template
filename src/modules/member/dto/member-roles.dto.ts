import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsUUID } from 'class-validator';

export class MemberRolesDto {
  @ApiProperty({
    type: [String],
    format: 'uuid',
    maxItems: 50,
    description:
      'Roles of the company (400 `invalid_roles` otherwise), without repeats in any case. The caller must hold every permission of each role given or taken, and the Admin role moves only at the hands of an Admin or the platform admin (403 `permission_escalation`)',
  })
  // Lowercased, so an id in upper case is the same role (and a repeat).
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? value.map((id: unknown) => (typeof id === 'string' ? id.toLowerCase() : id))
      : value,
  )
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  roleIds: string[];
}
