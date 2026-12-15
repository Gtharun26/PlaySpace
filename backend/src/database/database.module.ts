import { Global, Module } from '@nestjs/common';
import { DatabaseService } from './database.service';
import { DATABASE_ADAPTER } from './database.types';

@Global()
@Module({
  providers: [
    { provide: DATABASE_ADAPTER, useValue: undefined },
    DatabaseService,
  ],
  exports: [DatabaseService, DATABASE_ADAPTER],
})
export class DatabaseModule {}
