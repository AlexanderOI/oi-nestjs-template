import { ApiProperty } from '@nestjs/swagger';
import { PageResponseDto } from '#/platform/pagination/page-response.dto';
import { MemberRoleResponseDto } from '#/modules/member/dto/member-response.dto';

export class InviterResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  name: string;
}

export class PendingInvitationResponseDto {
  @ApiProperty({ format: 'uuid' })
  invitationId: string;

  @ApiProperty({ format: 'email' })
  email: string;

  @ApiProperty({
    type: [MemberRoleResponseDto],
    description:
      'Granted on acceptance; only roles still in the company, the Admin role first, then by name',
  })
  roles: MemberRoleResponseDto[];

  @ApiProperty({ description: 'When the link stops working' })
  expiresAt: Date;

  @ApiProperty({
    type: InviterResponseDto,
    nullable: true,
    description:
      'An account deleted with `DELETE /auth/me` keeps its name here; null only when its row is gone',
  })
  invitedBy: InviterResponseDto | null;

  @ApiProperty({ description: 'When the current link was sent' })
  createdAt: Date;
}

export class PendingInvitationPageResponseDto extends PageResponseDto(PendingInvitationResponseDto) {}
