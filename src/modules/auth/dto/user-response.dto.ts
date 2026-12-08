import { ApiProperty } from '@nestjs/swagger';

export class UserResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'email' })
  email: string;

  name: string;

  username: string;

  @ApiProperty({ description: 'Empty when the user has none' })
  avatar: string;

  @ApiProperty({ description: 'Whether the email has been verified' })
  verified: boolean;

  createdAt: Date;
}
