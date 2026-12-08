import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseBoolPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProduces,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { RequierePermisos } from '../autenticacion/decorators/requiere-permisos.decorator';
import { UsuarioActual } from '../autenticacion/decorators/usuario-actual.decorator';
import { Usuario } from '../usuarios/entities/usuario.entity';
import {
  ActualizarAsistenteJornadaDto,
  CrearAsistenteJornadaDto,
  GuardarAsistenciaJornadaDto,
  RespuestaAsistenteJornadaDto,
} from './dto/asistencia-jornada.dto';
import {
  ActualizarJornadaDto,
  CambiarFechaJornadaDto,
  AgregarBeneficiariosDto,
  AgregarMiembroEquipoDto,
  CambiarEstadoJornadaDto,
  CrearJornadaDto,
} from './dto/jornada.dto';
import { FiltrosJornadaDto } from './dto/filtros-jornada.dto';
import { FiltrosJornadaAsignadaDto } from './dto/filtros-jornada-asignada.dto';
import {
  ResumenJornadaDto,
  PlantillaFormularioResumenDto,
  RespuestaCrearJornadasDto,
  RespuestaJornadaDto,
  RespuestaPaginadaJornadasDto,
} from './dto/respuesta-jornada.dto';
import { JornadasService, type ResumenJornadas } from './jornadas.service';

@ApiTags('Jornadas')
@ApiBearerAuth('bearer')
@Controller('jornadas')
export class JornadasController {
  constructor(private readonly jornadasService: JornadasService) {}

  @Post()
  @RequierePermisos('jornadas.crear')
  @ApiOperation({ summary: 'Crear una o más jornadas (una por agente)' })
  @ApiResponse({ status: 201, type: RespuestaCrearJornadasDto })
  crear(
    @Body() dto: CrearJornadaDto,
    @UsuarioActual() usuario: Usuario,
  ): Promise<RespuestaCrearJornadasDto> {
    return this.jornadasService.crear(dto, usuario);
  }

  @Get()
  @RequierePermisos('jornadas.ver')
  @ApiOperation({ summary: 'Listar jornadas con filtros y paginación' })
  @ApiResponse({ status: 200, type: RespuestaPaginadaJornadasDto })
  listar(
    @Query() filtros: FiltrosJornadaDto,
    @UsuarioActual() usuario: Usuario,
  ): Promise<RespuestaPaginadaJornadasDto> {
    return this.jornadasService.listar(filtros, usuario);
  }

  @Get('resumen')
  @RequierePermisos('jornadas.ver')
  @ApiOperation({
    summary:
      'Conteos de jornadas por situación con los mismos filtros del listado (sin el de situación)',
  })
  resumenFiltrado(
    @Query() filtros: FiltrosJornadaDto,
    @UsuarioActual() usuario: Usuario,
  ): Promise<ResumenJornadas> {
    return this.jornadasService.resumenFiltrado(filtros, usuario);
  }

  @Get('ids')
  @RequierePermisos('jornadas.ver')
  @ApiOperation({
    summary:
      'Ids de todas las jornadas que cumplen los filtros (máximo 5000), para descargar lo filtrado',
  })
  idsFiltradas(
    @Query() filtros: FiltrosJornadaDto,
    @UsuarioActual() usuario: Usuario,
  ): Promise<{ ids: string[]; total: number }> {
    return this.jornadasService.idsFiltradas(filtros, usuario);
  }

  @Get('asignadas')
  @RequierePermisos('jornadas.ver')
  @ApiOperation({
    summary:
      'Listar jornadas asignadas al usuario autenticado (responsable o equipo)',
  })
  @ApiResponse({ status: 200, type: RespuestaPaginadaJornadasDto })
  listarAsignadas(
    @Query() filtros: FiltrosJornadaAsignadaDto,
    @UsuarioActual() usuario: Usuario,
  ): Promise<RespuestaPaginadaJornadasDto> {
    return this.jornadasService.listarAsignadasAUsuario(usuario, filtros);
  }

  @Get('catalogo-formularios')
  @RequierePermisos('jornadas.ver')
  @ApiOperation({
    summary:
      'Plantillas de formulario publicadas para elegir al crear o editar una jornada',
  })
  @ApiResponse({ status: 200, type: [PlantillaFormularioResumenDto] })
  listarCatalogoFormularios(): Promise<PlantillaFormularioResumenDto[]> {
    return this.jornadasService.listarCatalogoFormularios();
  }

  @Get(':id/resumen')
  @RequierePermisos('jornadas.ver')
  @ApiOperation({ summary: 'Obtener resumen de una jornada' })
  @ApiResponse({ status: 200, type: ResumenJornadaDto })
  async obtenerResumen(
    @Param('id', ParseUUIDPipe) id: string,
    @UsuarioActual() usuario: Usuario,
  ): Promise<ResumenJornadaDto> {
    await this.jornadasService.assertAccesoJornada(id, usuario);
    return this.jornadasService.obtenerResumen(id);
  }

  @Get(':id/asistencia/pdf')
  @RequierePermisos('jornadas.ver')
  @ApiOperation({
    summary: 'Descargar PDF de lista de asistencia (jornada grupal)',
  })
  @ApiProduces('application/pdf')
  @ApiResponse({ status: 200, description: 'PDF de asistencia' })
  async descargarPdfAsistencia(
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
    @UsuarioActual() usuario: Usuario,
  ): Promise<StreamableFile> {
    await this.jornadasService.assertAccesoJornada(id, usuario);
    const pdf = await this.jornadasService.generarPdfAsistencia(id);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="asistencia-jornada-${id.slice(0, 8)}.pdf"`,
    });
    return new StreamableFile(pdf);
  }

  @Get(':id/formulario/pdf')
  @RequierePermisos('jornadas.ver')
  @ApiOperation({
    summary: 'Descargar PDF con respuestas del formulario (jornada individual)',
  })
  @ApiProduces('application/pdf')
  @ApiResponse({ status: 200, description: 'PDF de formulario' })
  async descargarPdfFormulario(
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
    @UsuarioActual() usuario: Usuario,
  ): Promise<StreamableFile> {
    await this.jornadasService.assertAccesoJornada(id, usuario);
    const pdf = await this.jornadasService.generarPdfFormulario(id);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="formulario-jornada-${id.slice(0, 8)}.pdf"`,
    });
    return new StreamableFile(pdf);
  }

  @Get(':id/asistencia')
  @RequierePermisos('jornadas.ver')
  @ApiOperation({ summary: 'Listar asistentes de una jornada grupal' })
  @ApiResponse({ status: 200, type: [RespuestaAsistenteJornadaDto] })
  async listarAsistencia(
    @Param('id', ParseUUIDPipe) id: string,
    @UsuarioActual() usuario: Usuario,
  ): Promise<RespuestaAsistenteJornadaDto[]> {
    await this.jornadasService.assertAccesoJornada(id, usuario);
    return this.jornadasService.listarAsistencia(id);
  }

  @Put(':id/asistencia')
  @RequierePermisos('jornadas.editar')
  @ApiOperation({
    summary: 'Reemplazar la lista completa de asistencia de una jornada grupal',
  })
  @ApiResponse({ status: 200, type: [RespuestaAsistenteJornadaDto] })
  async guardarAsistencia(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: GuardarAsistenciaJornadaDto,
    @UsuarioActual() usuario: Usuario,
  ): Promise<RespuestaAsistenteJornadaDto[]> {
    await this.jornadasService.assertAccesoJornada(id, usuario);
    return this.jornadasService.guardarAsistencia(id, dto);
  }

  @Post(':id/asistencia')
  @RequierePermisos('jornadas.editar')
  @ApiOperation({ summary: 'Agregar un asistente a la lista de asistencia' })
  @ApiResponse({ status: 201, type: RespuestaAsistenteJornadaDto })
  async agregarAsistente(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CrearAsistenteJornadaDto,
    @UsuarioActual() usuario: Usuario,
  ): Promise<RespuestaAsistenteJornadaDto> {
    await this.jornadasService.assertAccesoJornada(id, usuario);
    return this.jornadasService.agregarAsistente(id, dto);
  }

  @Patch(':id/asistencia/:asistenteId')
  @RequierePermisos('jornadas.editar')
  @ApiOperation({
    summary: 'Actualizar nombre, documento o firma de un asistente',
  })
  @ApiResponse({ status: 200, type: RespuestaAsistenteJornadaDto })
  async actualizarAsistente(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('asistenteId', ParseUUIDPipe) asistenteId: string,
    @Body() dto: ActualizarAsistenteJornadaDto,
    @UsuarioActual() usuario: Usuario,
  ): Promise<RespuestaAsistenteJornadaDto> {
    await this.jornadasService.assertAccesoJornada(id, usuario);
    return this.jornadasService.actualizarAsistente(id, asistenteId, dto);
  }

  @Delete(':id/asistencia/:asistenteId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequierePermisos('jornadas.editar')
  @ApiOperation({ summary: 'Eliminar un asistente de la lista' })
  @ApiResponse({ status: 204 })
  async eliminarAsistente(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('asistenteId', ParseUUIDPipe) asistenteId: string,
    @UsuarioActual() usuario: Usuario,
  ): Promise<void> {
    await this.jornadasService.assertAccesoJornada(id, usuario);
    return this.jornadasService.eliminarAsistente(id, asistenteId);
  }

  @Get(':id')
  @RequierePermisos('jornadas.ver')
  @ApiOperation({ summary: 'Obtener una jornada por ID' })
  @ApiResponse({ status: 200, type: RespuestaJornadaDto })
  obtenerUna(
    @Param('id', ParseUUIDPipe) id: string,
    @UsuarioActual() usuario: Usuario,
  ): Promise<RespuestaJornadaDto> {
    return this.jornadasService.obtenerUna(id, usuario);
  }

  @Patch(':id/fecha')
  @RequierePermisos('jornadas.cambiar_fecha')
  @ApiOperation({
    summary:
      'Cambiar la fecha de una jornada ya capturada para reportarla en otro periodo (solo administrador). Queda registrado en Seguimiento.',
  })
  @ApiResponse({ status: 200, type: RespuestaJornadaDto })
  async cambiarFecha(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CambiarFechaJornadaDto,
    @UsuarioActual() usuario: Usuario,
  ): Promise<RespuestaJornadaDto> {
    await this.jornadasService.assertAccesoJornada(id, usuario);
    return this.jornadasService.cambiarFecha(id, dto, usuario);
  }

  @Patch(':id')
  @RequierePermisos('jornadas.editar')
  @ApiOperation({ summary: 'Actualizar datos de una jornada' })
  @ApiResponse({ status: 200, type: RespuestaJornadaDto })
  async actualizar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ActualizarJornadaDto,
    @UsuarioActual() usuario: Usuario,
  ): Promise<RespuestaJornadaDto> {
    await this.jornadasService.assertAccesoJornada(id, usuario);
    this.jornadasService.assertEdicionPermitida(dto, usuario);
    return this.jornadasService.actualizar(id, dto);
  }

  @Patch(':id/estado')
  @RequierePermisos('jornadas.cambiar_estado')
  @ApiOperation({ summary: 'Cambiar el estado de una jornada' })
  @ApiResponse({ status: 200, type: RespuestaJornadaDto })
  cambiarEstado(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CambiarEstadoJornadaDto,
    @UsuarioActual() usuario: Usuario,
  ): Promise<RespuestaJornadaDto> {
    return this.jornadasService.cambiarEstado(id, dto, usuario);
  }

  @Post(':id/beneficiarios')
  @RequierePermisos('jornadas.editar')
  @ApiOperation({ summary: 'Agregar beneficiarios a una jornada' })
  @ApiResponse({ status: 200, type: RespuestaJornadaDto })
  async agregarBeneficiarios(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AgregarBeneficiariosDto,
    @UsuarioActual() usuario: Usuario,
  ): Promise<RespuestaJornadaDto> {
    await this.jornadasService.assertAccesoJornada(id, usuario);
    this.jornadasService.assertNoTecnico(usuario);
    return this.jornadasService.agregarBeneficiarios(id, dto);
  }

  @Post(':id/equipo')
  @RequierePermisos('jornadas.editar')
  @ApiOperation({ summary: 'Agregar un miembro al equipo de la jornada' })
  @ApiResponse({ status: 200, type: RespuestaJornadaDto })
  async agregarMiembroEquipo(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AgregarMiembroEquipoDto,
    @UsuarioActual() usuario: Usuario,
  ): Promise<RespuestaJornadaDto> {
    await this.jornadasService.assertAccesoJornada(id, usuario);
    this.jornadasService.assertNoTecnico(usuario);
    return this.jornadasService.agregarMiembroEquipo(id, dto);
  }

  @Delete(':id/permanente')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequierePermisos('jornadas.eliminar')
  @ApiOperation({ summary: 'Eliminar permanentemente una jornada' })
  @ApiResponse({ status: 204 })
  eliminar(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('force', new ParseBoolPipe({ optional: true })) force?: boolean,
  ): Promise<void> {
    return this.jornadasService.eliminar(id, force ?? false);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @RequierePermisos('jornadas.eliminar')
  @ApiOperation({ summary: 'Cancelar una jornada' })
  @ApiResponse({ status: 200, type: RespuestaJornadaDto })
  cancelar(
    @Param('id', ParseUUIDPipe) id: string,
    @UsuarioActual() usuario: Usuario,
  ): Promise<RespuestaJornadaDto> {
    return this.jornadasService.cancelar(id, usuario);
  }
}
