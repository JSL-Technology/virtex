import { Check, Column, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { numericTransformer } from '../../common/database/numeric.transformer';

@Entity()
@Check('CHK_unit_of_measure_ratio', '"ratio" IS NULL OR "ratio" > 0')
export class UnitOfMeasure {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ unique: true })
  symbol: string;

  @Column()
  category: string;

  @Column({ unique: true })
  nameKey: string;

  /**
   * How many of the category's reference unit one of this unit is — 0.45359237 for the pound, the
   * kilogram being 1 (INV-14). Two units of a category that both carry one convert; `null` for a
   * unit whose size is the product's own (a box, a pack), which converts per product.
   */
  @Column({ type: 'numeric', precision: 24, scale: 12, nullable: true, transformer: numericTransformer })
  ratio: number | null;
}
