import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail } from 'class-validator';
import { MemberRolesDto } from '#/modules/member/dto/member-roles.dto';

export class InviteMemberDto extends MemberRolesDto {
  @ApiProperty({ format: 'email', description: 'Stored lowercased' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  email: string;
}
