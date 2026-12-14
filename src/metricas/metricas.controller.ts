import {
  BadRequestException,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequierePermisos } from '../autenticacion/decorators/requiere-permisos.decorator';
import { UsuarioActual } from '../autenticacion/decorators/usuario-actual.decorator';
import { rangoMes } from '../jornadas/utils/calcular-ejecutado-meta';
import { hoyIso } from '../evaluaciones/utils/ritmo-cuota';
import { Usuario } from '../usuarios/entities/usuario.entity';
import { FiltrosAvanceMensualDto, FiltrosMetricasDto } from './metricas.dto';
import { FiltroMetricas, MetricasService } from './metricas.service';

/** Periodo pedido; por defecto el mes en curso (hora de Colombia). */
function periodo(f: FiltrosMetricasDto): FiltroMetricas {
  const [a, m] = hoyIso().split('-').map(Number);
  const mes = rangoMes(a, m);
  const desde = (f.desde ?? mes.desde).slice(0, 10);
  const hasta = (f.hasta ?? mes.hasta).slice(0, 10);
  if (hasta < desde) {
    throw new BadRequestException('La fecha final es anterior a la inicial');
  }
  return { proyectoId: f.proyectoId, desde, hasta };
}

@ApiTags('Métricas')
@ApiBearerAuth('bearer')
@RequierePermisos('proyectos.ver')
@Controller('metricas')
export class MetricasController {
  constructor(private readonly metricasService: MetricasService) {}

  @Get('jornadas')
  @ApiOperation({
    summary:
      'Jornadas del periodo por estado, contra el periodo anterior y por proyecto o subactividad',
  })
  jornadas(@Query() f: FiltrosMetricasDto, @UsuarioActual() u: Usuario) {
    return this.metricasService.jornadas(u, periodo(f));
  }

  @Get('lineas-productivas')
  @ApiOperation({
    summary: 'Jornadas de ejecución del periodo por línea productiva',
  })
  lineas(@Query() f: FiltrosMetricasDto, @UsuarioActual() u: Usuario) {
    return this.metricasService.lineasProductivas(u, periodo(f));
  }

  @Get('tendencia')
  @ApiOperation({ summary: 'Planeado contra aprobado por mes (acumulado)' })
  tendencia(@Query() f: FiltrosMetricasDto, @UsuarioActual() u: Usuario) {
    return this.metricasService.tendencia(u, f.proyectoId);
  }

  @Get('metas-riesgo')
  @ApiOperation({ summary: 'Metas por ritmo, con proyección de cumplimiento' })
  metasRiesgo(@Query() f: FiltrosMetricasDto, @UsuarioActual() u: Usuario) {
    return this.metricasService.metasRiesgo(u, f.proyectoId);
  }

  @Get('proyectos/:proyectoId/avance-mensual')
  @ApiOperation({ summary: 'Avance por meta: mes elegido contra el anterior' })
  avanceMensual(
    @Param('proyectoId', ParseUUIDPipe) proyectoId: string,
    @Query() q: FiltrosAvanceMensualDto,
    @UsuarioActual() u: Usuario,
  ) {
    const [a, m] = hoyIso().split('-').map(Number);
    return this.metricasService.avanceMensual(
      u,
      proyectoId,
      q.anio ?? a,
      q.mes ?? m,
    );
  }

  @Get('territorio')
  @ApiOperation({
    summary:
      'Jornadas con ubicación del periodo (todos los proyectos activos visibles o uno)',
  })
  territorioGeneral(
    @Query() f: FiltrosMetricasDto,
    @UsuarioActual() u: Usuario,
  ) {
    return this.metricasService.territorio(u, periodo(f));
  }

  @Get('proyectos/:proyectoId/territorio')
  @ApiOperation({
    summary: 'Jornadas con ubicación y visitas por municipio del periodo',
  })
  territorio(
    @Param('proyectoId', ParseUUIDPipe) proyectoId: string,
    @Query() f: FiltrosMetricasDto,
    @UsuarioActual() u: Usuario,
  ) {
    return this.metricasService.territorio(u, {
      ...periodo(f),
      proyectoId,
    });
  }
}
