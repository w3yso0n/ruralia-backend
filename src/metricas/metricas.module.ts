import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Jornada } from '../jornadas/entities/jornada.entity';
import { UsuariosModule } from '../usuarios/usuarios.module';
import { MetricasController } from './metricas.controller';
import { MetricasService } from './metricas.service';

@Module({
  imports: [UsuariosModule, TypeOrmModule.forFeature([Jornada])],
  controllers: [MetricasController],
  providers: [MetricasService],
})
export class MetricasModule {}
