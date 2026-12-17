import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Proyecto } from '../proyectos/entities/proyecto.entity';
import { AlcanceTerritorialService } from '../usuarios/alcance-territorial.service';
import { Usuario } from '../usuarios/entities/usuario.entity';
import {
  DatosConvenioDto,
  DatosMesConvenioDto,
} from './dto/informe-convenio.dto';
import { InformeConvenioMes } from './entities/informe-convenio-mes.entity';
import { InformeConvenio } from './entities/informe-convenio.entity';

const MESES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

/** Fecha de columna `date` (texto o Date, según el driver) a dd/mm/aaaa. */
function fechaCorta(valor: Date | string | null): string {
  if (!valor) return '';
  const iso = typeof valor === 'string' ? valor : valor.toISOString();
  return iso.slice(0, 10).split('-').reverse().join('/');
}

@Injectable()
export class InformeConvenioService {
  constructor(
    @InjectRepository(InformeConvenio)
    private readonly convenioRepository: Repository<InformeConvenio>,
    @InjectRepository(InformeConvenioMes)
    private readonly mesRepository: Repository<InformeConvenioMes>,
    @InjectRepository(Proyecto)
    private readonly proyectoRepository: Repository<Proyecto>,
    private readonly alcanceTerritorialService: AlcanceTerritorialService,
  ) {}

  async obtener(
    proyectoId: string,
    anio: number,
    mes: number,
    usuario: Usuario,
  ) {
    // Trae pólizas y valores del contrato: no es información para el técnico.
    await this.alcanceTerritorialService.assertConsultaCompletaProyecto(
      usuario,
      proyectoId,
    );
    const [proyecto, convenio, meses] = await Promise.all([
      this.proyectoRepository.findOne({ where: { id: proyectoId } }),
      this.convenioRepository.findOne({ where: { proyectoId } }),
      // Una fila por mes del proyecto: volumen mínimo.
      this.mesRepository.find({
        where: { proyectoId },
        order: { anio: 'ASC', mes: 'ASC' },
      }),
    ]);
    if (!proyecto) {
      throw new NotFoundException(`Proyecto ${proyectoId} no encontrado`);
    }

    const indice = anio * 12 + mes;
    const anteriores = meses.filter((m) => m.anio * 12 + m.mes < indice);
    const actual = meses.find((m) => m.anio === anio && m.mes === mes);

    // Lo ejecutado a mano en meses previos, para el acumulado de cada fila.
    const ejecutadoPrevio: Record<string, number> = {};
    for (const m of anteriores) {
      for (const f of m.datos.filas) {
        ejecutadoPrevio[f.id] =
          (ejecutadoPrevio[f.id] ?? 0) + (f.ejecutado ?? 0);
      }
    }

    const previo = anteriores[anteriores.length - 1];
    return {
      anio,
      mes,
      datos: convenio?.datos ?? this.datosIniciales(proyecto),
      datosMes: actual?.datos ?? this.heredar(previo, anio, mes),
      mesGuardado: Boolean(actual),
      ejecutadoPrevio,
    };
  }

  async guardar(proyectoId: string, datos: DatosConvenioDto, usuario: Usuario) {
    await this.alcanceTerritorialService.assertPuedeGestionarProyecto(
      usuario,
      proyectoId,
    );
    await this.convenioRepository.upsert({ proyectoId, datos }, ['proyectoId']);
    return { guardado: true };
  }

  async guardarMes(
    proyectoId: string,
    anio: number,
    mes: number,
    datos: DatosMesConvenioDto,
    usuario: Usuario,
  ) {
    await this.alcanceTerritorialService.assertPuedeGestionarProyecto(
      usuario,
      proyectoId,
    );
    await this.mesRepository.upsert({ proyectoId, anio, mes, datos }, [
      'proyectoId',
      'anio',
      'mes',
    ]);
    return { guardado: true };
  }

  /** Antes de capturar nada se propone lo que el proyecto ya sabe. */
  private datosIniciales(proyecto: Proyecto): DatosConvenioDto {
    return {
      general: {
        numero: '',
        contratista: '',
        direccion: '',
        nit: '',
        fechaSuscripcion: '',
        objeto: proyecto.descripcion ?? '',
        bpin: /\b\d{11,14}\b/.exec(proyecto.nombre)?.[0] ?? '',
        lugar: '',
        plazo: '',
        fechaInicio: fechaCorta(proyecto.fechaInicio),
        modificatorios: [],
        fechaFin: fechaCorta(proyecto.fechaFin),
        cdpNumero: '',
        cdpFecha: '',
        cdpValor: null,
        rpNumero: '',
        rpFecha: '',
        rpValor: null,
        valorInicial: null,
        nombreAporte: 'Aporte municipio',
        aporte: null,
        nombreContrapartida: 'Aporte contrapartida',
        contrapartida: null,
        valorFinal: null,
        suspensionNumero: 'N/A',
        suspensionFecha: 'N/A',
        suspensionPeriodo: 'N/A',
        reinicio: 'N/A',
      },
      polizas: [],
      municipios: [],
      desembolsos: [],
      obligaciones: [],
      filas: [],
    };
  }

  /**
   * Un mes sin capturar parte del anterior: obligaciones y desembolsos casi no
   * cambian. El avance físico y las cantidades sí, y quedan vacíos.
   */
  private heredar(
    previo: InformeConvenioMes | undefined,
    anio: number,
    mes: number,
  ): DatosMesConvenioDto {
    if (!previo) {
      return {
        avanceFisico: null,
        desembolsosPagados: 0,
        obligaciones: [],
        filas: [],
      };
    }
    // "del mes de octubre 2026" pasa a "del mes de noviembre 2026".
    const mesPrevio = new RegExp(
      `${MESES[previo.mes - 1]}( de)? ${previo.anio}`,
      'gi',
    );
    const alMes = (texto: string) =>
      texto.replace(
        mesPrevio,
        (_todo, de?: string) => `${MESES[mes - 1]}${de ?? ''} ${anio}`,
      );
    return {
      avanceFisico: null,
      desembolsosPagados: previo.datos.desembolsosPagados,
      obligaciones: previo.datos.obligaciones.map((o) => ({
        id: o.id,
        actividades: alMes(o.actividades),
        soportes: alMes(o.soportes),
      })),
      filas: [],
    };
  }
}
