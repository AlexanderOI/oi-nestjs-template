import { ApiProperty } from '@nestjs/swagger';

export class MyCompanyResponseDto {
  @ApiProperty({ format: 'uuid', description: 'Send it as X-Company-Id' })
  id: string;

  name: string;

  slug: string;

  @ApiProperty({
    description:
      'Public URL of the logo (`PUT /companies/{id}/logo`); empty when it has none',
  })
  logoUrl: string;

  @ApiProperty({ example: ['Admin'], description: 'Your role names in it' })
  roles: string[];

  @ApiProperty({ description: "Whether you hold the company's Admin role" })
  isAdmin: boolean;
}
