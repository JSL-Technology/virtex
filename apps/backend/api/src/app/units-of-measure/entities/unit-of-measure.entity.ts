
import { Entity, PrimaryGeneratedColumn, Column } from 'typeorm';

@Entity('unit_of_measure')
export class UnitOfMeasure {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ unique: true })
  symbol: string;

  @Column()
  category: string;

  @Column({ unique: true })
  nameKey: string;
}