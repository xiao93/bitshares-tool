import { Button } from '@/components/ui/button';
import { useI18n } from '../i18n.tsx';

const PRESETS = [
  { hours: 1, key: 'hour1' },
  { hours: 6, key: 'hour6' },
  { hours: 24, key: 'hour24' },
  { hours: 72, key: 'day3' },
  { hours: 168, key: 'day7' },
] as const;

export function ExpirationChoices({
  choice, custom, onChoice, onCustom,
}: {
  choice: number | 'custom';
  custom: string;
  onChoice: (choice: number | 'custom') => void;
  onCustom: (value: string) => void;
}) {
  const { t } = useI18n();
  const min = localDateTimeValue(new Date(Date.now() + 30 * 60 * 1000));
  const max = localDateTimeValue(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000));
  return (
    <div className="mt-3">
      <p className="text-sm">{t('duration')}</p>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {PRESETS.map((preset) => (
          <Button key={preset.hours} type="button" variant={choice === preset.hours ? 'default' : 'outline'} className="h-8" aria-pressed={choice === preset.hours} onClick={() => onChoice(preset.hours)}>
            {t(preset.key)}
          </Button>
        ))}
        <Button type="button" variant={choice === 'custom' ? 'default' : 'outline'} className="h-8" aria-pressed={choice === 'custom'} onClick={() => onChoice('custom')}>{t('custom')}</Button>
      </div>
      {choice === 'custom' ? (
        <input type="datetime-local" className="mt-2 h-9 max-w-xs border bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" min={min} max={max} value={custom} onChange={(event) => onCustom(event.target.value)} />
      ) : null}
    </div>
  );
}

function localDateTimeValue(date: Date): string {
  const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return shifted.toISOString().slice(0, 16);
}
