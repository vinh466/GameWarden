import { ApiError } from '../api/client.ts';
import { errorText, type TFunction } from '../i18n/index.ts';

export interface DeleteConfirmation {
  name: string;
  purge: boolean;
  confirmName: string;
}

/** Deleting without purge needs only the modal; purging needs the instance's name typed exactly. */
export function canDelete({ name, purge, confirmName }: DeleteConfirmation): boolean {
  if (!purge) return true;
  return name.length > 0 && confirmName === name;
}

export interface DeleteRequestBody {
  purge: boolean;
  confirmName?: string;
}

/** The DELETE body: the typed value is sent as `confirmName` unchanged, and only when purging. */
export function deleteRequestBody(purge: boolean, confirmName: string): DeleteRequestBody {
  return purge ? { purge: true, confirmName } : { purge: false };
}

export function deleteErrorText(t: TFunction, error: unknown): string {
  if (error instanceof ApiError && error.code === 'adapter-missing') return t('delete.adapterMissing');
  return errorText(t, error);
}
