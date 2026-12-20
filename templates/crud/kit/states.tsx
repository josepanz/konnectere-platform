import { ProblemError } from '@konnectere/contracts';
import { ErrorState, Spinner } from '@konnectere/ui';
import { useCrudT } from './i18n';

export function Loading() {
  return (
    <div className="flex justify-center p-10">
      <Spinner size="lg" />
    </div>
  );
}

/** Error de carga: 404 y 403 con su propio texto; el resto, genérico con reintento. */
export function LoadError({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const t = useCrudT();
  const status = error instanceof ProblemError ? error.status : undefined;
  if (status === 404) return <ErrorState title={t('crud.notFound')} description="" />;
  if (status === 403) return <ErrorState title={t('crud.forbidden')} description="" />;
  return (
    <ErrorState
      title={t('crud.loadError')}
      {...(onRetry ? { onRetry } : {})}
      retryLabel={t('crud.retry')}
    />
  );
}

/** Mensaje de un error de escritura (detalle del problem+json si es 4xx). */
export function errorMessage(error: unknown, t: (key: string) => string): string {
  if (error instanceof ProblemError && error.status === 403) return t('crud.forbidden');
  if (error instanceof ProblemError && error.status < 500)
    return error.problem.detail ?? error.problem.title;
  return t('crud.unexpectedError');
}
