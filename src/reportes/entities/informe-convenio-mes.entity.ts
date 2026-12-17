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
import type { DatosMesConvenioDto } from '../dto/informe-convenio.dto';

/** Lo que cambia cada mes en el informe del convenio. */
@Entity('informes_convenio_mes')
@Unique('UQ_informe_convenio_mes', ['proyectoId', 'anio', 'mes'])
export class InformeConvenioMes {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'proyecto_id', type: 'uuid' })
  proyectoId: string;

  @ManyToOne(() => Proyecto, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'proyecto_id' })
  proyecto: Proyecto;

  @Column({ type: 'int' })
  anio: number;

  @Column({ type: 'int' })
  mes: number;

  @Column({ type: 'jsonb' })
  datos: DatosMesConvenioDto;

  @UpdateDateColumn({ name: 'actualizado_en' })
  actualizadoEn: Date;
}
