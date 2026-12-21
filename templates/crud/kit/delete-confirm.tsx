import { ProblemError } from '@konnectere/contracts';
import { ConfirmDialog } from '@konnectere/ui';
import { useRef, useState } from 'react';
import { useCrudT } from './i18n';
import { errorMessage } from './states';

interface DeleteConfirmProps {
  /** Nombre del registro a borrar (`undefined` = cerrado). */
  name: string | undefined;
  onClose: () => void;
  onDelete: () => Promise<void>;
}

/** Confirmación de borrado: si falla queda abierto con el motivo; un 404 (ya no existe) cuenta como borrado. */
export function DeleteConfirm({ name, onClose, onDelete }: DeleteConfirmProps) {
  const t = useCrudT();
  const [error, setError] = useState<string | undefined>();
  const failed = useRef(false);
  return (
    <ConfirmDialog
      open={name !== undefined}
      onOpenChange={(open) => {
        if (open) return;
        if (failed.current) failed.current = false;
        else {
          setError(undefined);
          onClose();
        }
      }}
      title={t('crud.confirmDeleteTitle')}
      description={
        <>
          {t('crud.confirmDelete', { name: name ?? '' })}
          {error ? (
            <span role="alert" className="mt-2 block font-medium text-destructive">
              {error}
            </span>
          ) : null}
        </>
      }
      confirmLabel={t('crud.delete')}
      cancelLabel={t('crud.cancel')}
      tone="destructive"
      onConfirm={async () => {
        setError(undefined);
        failed.current = false;
        try {
          await onDelete();
        } catch (e) {
          if (!(e instanceof ProblemError && e.status === 404)) {
            failed.current = true;
            setError(errorMessage(e, t));
          }
        }
      }}
    />
  );
}
