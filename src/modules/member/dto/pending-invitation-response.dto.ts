import { ApiProperty } from '@nestjs/swagger';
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
    description: 'Null once that account is deleted',
  })
  invitedBy: InviterResponseDto | null;

  @ApiProperty({ description: 'When the current link was sent' })
  createdAt: Date;
}

export class PendingInvitationPageResponseDto {
  items: PendingInvitationResponseDto[];

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Pass as `after` for the next page; null on the last one',
  })
  nextCursor: string | null;
}
