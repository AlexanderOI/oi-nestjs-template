import { ApiProperty } from '@nestjs/swagger';
import {
  COMPANY_AUDIT_ACTIONS,
  type CompanyAuditAction,
} from '#/modules/audit/audit-actions';
import { PageResponseDto } from '#/platform/pagination/page-response.dto';

export class AuditUserResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  name: string;
}

export class AuditLogResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: COMPANY_AUDIT_ACTIONS })
  action: string;

  @ApiProperty({ description: 'The action in words, to show to users' })
  description: string;

  @ApiProperty({
    type: AuditUserResponseDto,
    nullable: true,
    description:
      'Who performed it. An account deleted with `DELETE /auth/me` keeps its name here; null only when its row is gone',
  })
  user: AuditUserResponseDto | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The id of what was affected',
  })
  entityId: string | null;

  @ApiProperty({
    type: Object,
    nullable: true,
    description:
      'The data before the action; null when something was created or there is nothing to show (a password reset)',
  })
  before: unknown;

  @ApiProperty({
    type: Object,
    nullable: true,
    description:
      'The data after the action; null when something was deleted or there is nothing to show (a password reset)',
  })
  after: unknown;

  @ApiProperty({ description: 'When the action was performed' })
  createdAt: Date;
}

export class AuditLogPageResponseDto extends PageResponseDto(
  AuditLogResponseDto,
) {}

export class AuditActionResponseDto {
  @ApiProperty({ enum: COMPANY_AUDIT_ACTIONS })
  action: CompanyAuditAction;

  description: string;
}
