import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequierePermisos } from '../autenticacion/decorators/requiere-permisos.decorator';
import { UsuarioActual } from '../autenticacion/decorators/usuario-actual.decorator';
import { Usuario } from '../usuarios/entities/usuario.entity';
import {
  DatosConvenioDto,
  DatosMesConvenioDto,
  PeriodoInformeDto,
} from './dto/informe-convenio.dto';
import { InformeConvenioService } from './informe-convenio.service';

@ApiTags('Reportes')
@ApiBearerAuth('bearer')
@RequierePermisos('proyectos.ver')
@Controller('reportes/proyecto/:proyectoId/informe-convenio')
export class InformeConvenioController {
  constructor(private readonly servicio: InformeConvenioService) {}

  @Get()
  @ApiOperation({ summary: 'Datos del convenio y del mes para el informe' })
  obtener(
    @Param('proyectoId', ParseUUIDPipe) proyectoId: string,
    @Query() p: PeriodoInformeDto,
    @UsuarioActual() usuario: Usuario,
  ) {
    return this.servicio.obtener(proyectoId, p.anio, p.mes, usuario);
  }

  @Put()
  @RequierePermisos('proyectos.editar')
  @ApiOperation({ summary: 'Guardar los datos fijos del convenio' })
  guardar(
    @Param('proyectoId', ParseUUIDPipe) proyectoId: string,
    @Body() datos: DatosConvenioDto,
    @UsuarioActual() usuario: Usuario,
  ) {
    return this.servicio.guardar(proyectoId, datos, usuario);
  }

  @Put('mes')
  @RequierePermisos('proyectos.editar')
  @ApiOperation({ summary: 'Guardar los datos de un mes del informe' })
  guardarMes(
    @Param('proyectoId', ParseUUIDPipe) proyectoId: string,
    @Query() p: PeriodoInformeDto,
    @Body() datos: DatosMesConvenioDto,
    @UsuarioActual() usuario: Usuario,
  ) {
    return this.servicio.guardarMes(proyectoId, p.anio, p.mes, datos, usuario);
  }
}
