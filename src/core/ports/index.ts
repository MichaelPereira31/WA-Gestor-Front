/**
 * Portas (interfaces) para evolução sem reescrever o core.
 * Hoje: implementação local (IndexedDB) + WhatsApp Web assistido (sem envio automático).
 * Amanhã: backend Go, WhatsApp Business Cloud API, backup em nuvem.
 */
import type { Contact } from '../domain/types';

export interface OutgoingMessage {
  contact: Pick<Contact, 'id' | 'phone' | 'name'>;
  text: string;
}

export type SendResult =
  | { ok: true; mode: 'opened_chat' | 'delivered'; externalId?: string }
  | { ok: false; reason: string };

/** Provedor de mensagens. WhatsAppWebAssisted abre a conversa com texto preenchido; o usuário envia. */
export interface MessagingProvider {
  readonly id: string;
  readonly requiresUserAction: boolean;
  send(msg: OutgoingMessage): Promise<SendResult>;
}

/** Sincronização com backend remoto (futuro). */
export interface SyncAdapter {
  pull(since?: string): Promise<{ changes: unknown[]; cursor: string }>;
  push(changes: unknown[]): Promise<void>;
}

/** Backup em nuvem (futuro). Hoje o backup é um arquivo JSON local. */
export interface BackupProvider {
  upload(blob: Blob, name: string): Promise<string>;
  list(): Promise<{ name: string; createdAt: string }[]>;
}
