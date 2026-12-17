import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { Proyecto } from '../../proyectos/entities/proyecto.entity';
import type { DatosConvenioDto } from '../dto/informe-convenio.dto';

/**
 * Datos del convenio que pide el informe mensual y no existen en otra parte de
 * la plataforma (contrato, pólizas, desembolsos, obligaciones). Son de captura
 * y se leen siempre completos, por eso van en jsonb y no en tablas sueltas.
 */
@Entity('informes_convenio')
@Unique('UQ_informe_convenio_proyecto', ['proyectoId'])
export class InformeConvenio {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'proyecto_id', type: 'uuid' })
  proyectoId: string;

  @ManyToOne(() => Proyecto, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'proyecto_id' })
  proyecto: Proyecto;

  @Column({ type: 'jsonb' })
  datos: DatosConvenioDto;

  @UpdateDateColumn({ name: 'actualizado_en' })
  actualizadoEn: Date;
}
