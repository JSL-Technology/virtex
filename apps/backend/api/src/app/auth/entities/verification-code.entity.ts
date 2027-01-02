
import { Entity, Column, PrimaryGeneratedColumn, ManyToOne, JoinColumn, Index } from 'typeorm';
import { User } from '../../users/entities/user.entity/user.entity';

export enum VerificationType {
  PHONE_VERIFY = 'PHONE_VERIFY',
  LOGIN_2FA = 'LOGIN_2FA',
  EMAIL_VERIFY = 'EMAIL_VERIFY',
}

/**
 * One-time codes: a person's (confirming their email or phone, the second factor of their sign-in)
 * or an address's or phone's that nobody holds yet (the sign-up). The application reaches them only
 * through `VerificationCodeStore`, by kind and owner (`VerificationCodeRowSecurity1790201400000`).
 */
@Entity({ name: 'verification_codes' })
@Index('IDX_verification_codes_person_kind', ['userId', 'type'], { where: '"user_id" IS NOT NULL' })
@Index('IDX_verification_codes_target_kind', ['target', 'type'], { where: '"user_id" IS NULL' })
export class VerificationCode {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', nullable: true })
  userId?: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'user_id' })
  user?: User;

  @Column({ nullable: true })
  target?: string; // email or phone number for unauthenticated users

  @Column()
  code: string; // Hashed

  @Column({ nullable: true })
  payload?: string; // extra metadata

  @Column({
    type: 'enum',
    enum: VerificationType,
  })
  type: VerificationType;

  @Index()
  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  @Column({ type: 'integer', default: 0 })
  attempts: number;

  @Column({ name: 'last_attempt_at', type: 'timestamptz', nullable: true })
  lastAttemptAt?: Date;

  @Column({ type: 'timestamptz', default: () => 'CURRENT_TIMESTAMP' })
  createdAt: Date;
}
