import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class ModificatorioDto {
  @IsString()
  @MaxLength(300)
  nombre: string;

  @IsString()
  @MaxLength(2000)
  detalle: string;
}

/** Fechas como texto (dd/mm/aaaa): el informe también usa "N/A". */
export class GeneralConvenioDto {
  @IsString()
  @MaxLength(300)
  numero: string;

  @IsString()
  @MaxLength(300)
  contratista: string;

  @IsString()
  @MaxLength(300)
  direccion: string;

  @IsString()
  @MaxLength(300)
  nit: string;

  @IsString()
  @MaxLength(300)
  fechaSuscripcion: string;

  @IsString()
  @MaxLength(5000)
  objeto: string;

  @IsString()
  @MaxLength(300)
  bpin: string;

  @IsString()
  @MaxLength(300)
  lugar: string;

  @IsString()
  @MaxLength(300)
  plazo: string;

  @IsString()
  @MaxLength(300)
  fechaInicio: string;

  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ModificatorioDto)
  modificatorios: ModificatorioDto[];

  @IsString()
  @MaxLength(300)
  fechaFin: string;

  @IsString()
  @MaxLength(300)
  cdpNumero: string;

  @IsString()
  @MaxLength(300)
  cdpFecha: string;

  @IsNumber()
  @Min(0)
  @IsOptional()
  cdpValor: number | null;

  @IsString()
  @MaxLength(300)
  rpNumero: string;

  @IsString()
  @MaxLength(300)
  rpFecha: string;

  @IsNumber()
  @Min(0)
  @IsOptional()
  rpValor: number | null;

  @IsNumber()
  @Min(0)
  @IsOptional()
  valorInicial: number | null;

  @IsString()
  @MaxLength(300)
  nombreAporte: string;

  @IsNumber()
  @Min(0)
  @IsOptional()
  aporte: number | null;

  @IsString()
  @MaxLength(300)
  nombreContrapartida: string;

  @IsNumber()
  @Min(0)
  @IsOptional()
  contrapartida: number | null;

  @IsNumber()
  @Min(0)
  @IsOptional()
  valorFinal: number | null;

  @IsString()
  @MaxLength(300)
  suspensionNumero: string;

  @IsString()
  @MaxLength(300)
  suspensionFecha: string;

  @IsString()
  @MaxLength(300)
  suspensionPeriodo: string;

  @IsString()
  @MaxLength(300)
  reinicio: string;
}

export class PolizaConvenioDto {
  @IsIn(['RESPONSABILIDAD', 'CUMPLIMIENTO'])
  tipo: 'RESPONSABILIDAD' | 'CUMPLIMIENTO';

  @IsString()
  @MaxLength(300)
  compania: string;

  @IsString()
  @MaxLength(300)
  numero: string;

  @IsString()
  @MaxLength(300)
  anexo: string;

  @IsString()
  @MaxLength(300)
  amparo: string;

  @IsNumber()
  @Min(0)
  @IsOptional()
  valor: number | null;

  @IsString()
  @MaxLength(300)
  desde: string;

  @IsString()
  @MaxLength(300)
  hasta: string;
}

export class MunicipioConvenioDto {
  @IsString()
  @MaxLength(300)
  nombre: string;

  @IsString()
  @MaxLength(300)
  clasificacion: string;

  @IsString()
  @MaxLength(300)
  latitud: string;

  @IsString()
  @MaxLength(300)
  longitud: string;
}

/** En orden: los pagados se cuentan desde el primero, mes a mes. */
export class DesembolsoConvenioDto {
  @IsNumber()
  @Min(0)
  @IsOptional()
  valor: number | null;
}

export class ObligacionConvenioDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  id: string;

  @IsString()
  @MaxLength(5000)
  texto: string;
}

/** Fila de avance que no sale de jornadas (laboratorio, insumos, abono). */
export class FilaConvenioDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  id: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  subactividad: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  nombre: string;

  @IsNumber()
  @Min(0)
  @IsOptional()
  anterior: number | null;

  @IsNumber()
  @Min(0)
  @IsOptional()
  total: number | null;
}

export class DatosConvenioDto {
  @ValidateNested()
  @Type(() => GeneralConvenioDto)
  @IsNotEmpty()
  general: GeneralConvenioDto;

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PolizaConvenioDto)
  polizas: PolizaConvenioDto[];

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => MunicipioConvenioDto)
  municipios: MunicipioConvenioDto[];

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => DesembolsoConvenioDto)
  desembolsos: DesembolsoConvenioDto[];

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ObligacionConvenioDto)
  obligaciones: ObligacionConvenioDto[];

  @IsArray()
  @ArrayMaxSize(300)
  @ValidateNested({ each: true })
  @Type(() => FilaConvenioDto)
  filas: FilaConvenioDto[];
}

export class ObligacionMesDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  id: string;

  @IsString()
  @MaxLength(5000)
  actividades: string;

  @IsString()
  @MaxLength(5000)
  soportes: string;
}

export class FilaMesDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  id: string;

  @IsNumber()
  @Min(0)
  @IsOptional()
  programado: number | null;

  @IsNumber()
  @Min(0)
  @IsOptional()
  ejecutado: number | null;
}

export class DatosMesConvenioDto {
  @IsNumber()
  @Min(0)
  @Max(100)
  @IsOptional()
  avanceFisico: number | null;

  @IsInt()
  @Min(0)
  desembolsosPagados: number;

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ObligacionMesDto)
  obligaciones: ObligacionMesDto[];

  @IsArray()
  @ArrayMaxSize(300)
  @ValidateNested({ each: true })
  @Type(() => FilaMesDto)
  filas: FilaMesDto[];
}

export class PeriodoInformeDto {
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  anio: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  mes: number;
}
