import { ApiProperty } from '@nestjs/swagger';
import {
  MEMBERSHIP_STATUSES,
  type MembershipStatus,
} from '#/modules/company/company.schema';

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
    enum: MEMBERSHIP_STATUSES,
    description:
      '`invited`: an existing account that has not accepted yet; `disabled`: deactivated in this company',
  })
  status: MembershipStatus;

  @ApiProperty({
    type: [MemberRoleResponseDto],
    description: 'The Admin role first, then by name',
  })
  roles: MemberRoleResponseDto[];

  @ApiProperty({ description: "Whether the member holds the company's Admin role" })
  isAdmin: boolean;
}

export class MemberPageResponseDto {
  items: MemberResponseDto[];

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Pass as `after` for the next page; null on the last one',
  })
  nextCursor: string | null;
}

export class InvitationResponseDto {
  @ApiProperty({ format: 'email' })
  email: string;

  @ApiProperty({ description: 'When the link stops working (72 h)' })
  expiresAt: Date;
}
