import { ApiProperty } from '@nestjs/swagger';
import { PageResponseDto } from '#/platform/pagination/page-response.dto';
import {
  MEMBER_STATUSES,
  type MemberStatus,
} from '#/modules/member/member.repository';

export class MemberRoleResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  name: string;
}

export class MemberResponseDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  email: string;

  name: string;

  username: string;

  @ApiProperty({
    enum: MEMBER_STATUSES,
    description: '`disabled`: deactivated in this company',
  })
  status: MemberStatus;

  @ApiProperty({
    description:
      'Whether the account was created by accepting this company\'s invitation: it belongs to the company and cannot leave it',
  })
  bound: boolean;

  @ApiProperty({
    type: [MemberRoleResponseDto],
    description: 'The Admin role first, then by name',
  })
  roles: MemberRoleResponseDto[];

  @ApiProperty({ description: "Whether the member holds the company's Admin role" })
  isAdmin: boolean;
}

export class MemberPageResponseDto extends PageResponseDto(MemberResponseDto) {}

export class InvitationResponseDto {
  @ApiProperty({ format: 'email' })
  email: string;

  @ApiProperty({ description: 'When the link stops working (72 h)' })
  expiresAt: Date;
}
