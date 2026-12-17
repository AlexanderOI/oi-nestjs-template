import { ApiProperty } from '@nestjs/swagger';

export class CompanyBySlugResponseDto {
  @ApiProperty({ format: 'uuid', description: 'Send it as X-Company-Id' })
  id: string;

  @ApiProperty({ example: 'acme', description: 'The current slug' })
  slug: string;

  name: string;

  @ApiProperty({
    description:
      'Public URL of the logo (`PUT /companies/{id}/logo`); empty when it has none',
  })
  logoUrl: string;

  @ApiProperty({
    description:
      'True when the slug asked for is an earlier one: redirect to `slug`',
  })
  redirected: boolean;
}
