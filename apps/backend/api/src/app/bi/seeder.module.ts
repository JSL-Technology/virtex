import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule, TypeOrmModuleOptions } from '@nestjs/typeorm';
import { BiModule } from './bi.module';
import { sessionStartupOptions } from '../common/database/session-declarations';



@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env.local', '.env'],
    }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService): TypeOrmModuleOptions => ({
        type: 'postgres',
        host: config.get<string>('DB_HOST'),
        port: config.get<number>('DB_PORT'),
        username: config.get<string>('DB_USERNAME'),
        password: config.get<string>('DB_PASSWORD'),
        database: config.get<string>('DB_NAME'),
        autoLoadEntities: true,
        // Never: `dim_time` is created by the baseline migration, so seeding needs a migrated
        // database, not a synchronized one. This module reads the environment raw — no
        // validation schema — and `config.get<boolean>` returned the STRING 'false', which is
        // truthy: `DB_SYNCHRONIZE=false` used to synchronize the schema (AUDIT-011).
        synchronize: false,
        logging: false,
        // As every connection of this version (session-declarations.ts).
        extra: { options: sessionStartupOptions() },
      }),
    }),
    BiModule,
  ],
})
export class SeederModule {}
