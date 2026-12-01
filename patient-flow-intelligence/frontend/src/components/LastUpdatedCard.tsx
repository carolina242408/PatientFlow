import { useTranslation } from 'react-i18next'

interface LastUpdatedCardProps {
  timestamp: Date
  className?: string
  showSeconds?: boolean
}

export function LastUpdatedCard({
  timestamp,
  className = '',
  showSeconds = false,
}: LastUpdatedCardProps) {
  const { t, i18n } = useTranslation()

  const formattedTime = new Intl.DateTimeFormat(i18n.resolvedLanguage, {
    hour: '2-digit',
    minute: '2-digit',
    ...(showSeconds ? { second: '2-digit' } : {}),
  }).format(timestamp)

  return (
    <div
      className={`rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs text-gray-500 ${className}`.trim()}
    >
      {t('dashboard.lastUpdated', {
        time: formattedTime,
      })}
    </div>
  )
}
