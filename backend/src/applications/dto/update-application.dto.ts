import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

/** Metadata-only edits. Topology has dedicated relationship-preserving routes. */
export class UpdateApplicationDto {
  @IsOptional() @IsString() @IsNotEmpty() name?: string;
  @IsOptional() @IsString() technicalOwner?: string;
  @IsOptional() @IsString() businessUnit?: string;
  @IsOptional() @IsString() description?: string;
}
